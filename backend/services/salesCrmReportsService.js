const mongoose = require('mongoose');
const { parse } = require('json2csv');
const { isMongoConnected } = require('../config/db');
const { loadContactsByIds, loadDevicesByOwnerIds } = require('../utils/crmBatchLoad');
const { ensureSnapshotReady } = require('../utils/crmSnapshotCache');

const AGG_OPTS = { maxTimeMS: 600000, allowDiskUse: true };

const CONTACT_PROJECTION = {
    contact_id: 1,
    account: 1,
    profile: 1,
    location: 1,
    custom_fields: 1,
    tags: 1,
    phone: 1,
    submited_by_user_name: 1,
    created_by_user_name: 1,
};

const DEVICE_PROJECT = {
    electronic_id: 1,
    serial_number: 1,
    'provisioning.serial_number': 1,
    'product.name': 1,
    custom_fields: 1,
};

const DEVICE_LOOKUP = {
    $lookup: {
        from: 'Devices',
        let: { cid: '$_id' },
        pipeline: [
            { $match: { $expr: { $eq: ['$ownership.id', '$$cid'] } } },
            { $limit: 1 },
            { $project: DEVICE_PROJECT },
        ],
        as: 'devices',
    },
};

const ALL_DEVICES_LOOKUP = {
    $lookup: {
        from: 'Devices',
        let: { cid: '$_id' },
        pipeline: [
            { $match: { $expr: { $eq: ['$ownership.id', '$$cid'] } } },
            { $project: DEVICE_PROJECT },
        ],
        as: 'devices',
    },
};

const assertMongoConnected = () => {
    if (!isMongoConnected()) {
        const err = new Error('MongoDB is not connected. These reports require CRM MongoDB Atlas.');
        err.statusCode = 503;
        throw err;
    }
};

const requireDateRange = (startDate, endDate) => {
    if (!startDate || !endDate) {
        const err = new Error('startDate and endDate are required');
        err.statusCode = 400;
        throw err;
    }
};

const getDateRangeTimestamps = (startDate, endDate) => {
    const startTimestamp = Math.floor(new Date(startDate).setUTCHours(0, 0, 0, 0) / 1000);
    const endTimestamp = Math.floor(new Date(endDate).setUTCHours(23, 59, 59, 999) / 1000);
    return { startTimestamp, endTimestamp };
};

const formatCsvDate = (value) => {
    if (value === null || value === undefined || value === '') return '';
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return '';
    const date = new Date(ts * 1000);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const formatLegacyDate = (value) => {
    if (value === null || value === undefined || value === '') return '';
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return '';
    const date = new Date(ts * 1000);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getMonth() + 1}/${date.getDate()}/${String(date.getFullYear()).slice(-2)} ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
};

const formatLegacyDateOnly = (value) => {
    if (value === null || value === undefined || value === '') return '';
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return '';
    // Maldives calendar day (UTC+5)
    const date = new Date((ts + 5 * 3600) * 1000);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${String(date.getUTCFullYear()).slice(-2)}`;
};

const getCustomField = (fields, key) => {
    if (!Array.isArray(fields)) return '';
    const field = fields.find((item) => item?.key === key);
    return field?.value_label ?? field?.value ?? '';
};

const normalizePhone = (phone) => {
    if (Array.isArray(phone)) return phone.filter(Boolean).join(',');
    return phone ? String(phone) : '';
};

const normalizeElectronicId = (value) => String(value || '').replace(/:/g, '');

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const formatMaldivesDate = (value) => {
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return '';
    return new Date((ts + 5 * 3600) * 1000).toISOString().slice(0, 10);
};

const mapSingleDeviceFields = (device) => {
    if (!device) {
        return {
            smartcardId: '',
            settopboxId: '',
            barcode: '',
            clientId: '',
            stbType: '',
            smartLabsId: '',
            smartLabsSerial: '',
        };
    }
    const deviceFields = device.custom_fields || [];
    return {
        smartcardId: normalizeElectronicId(device.electronic_id)
            || getCustomField(deviceFields, 'smartcard_id')
            || getCustomField(deviceFields, 'smartcard'),
        settopboxId: device.provisioning?.serial_number || device.serial_number || '',
        barcode: getCustomField(deviceFields, 'code') || getCustomField(deviceFields, 'barcode') || '',
        clientId: getCustomField(deviceFields, 'client_id') || '',
        stbType: device.product?.name || '',
        smartLabsId: getCustomField(deviceFields, 'smartlabs_id') || '',
        smartLabsSerial: getCustomField(deviceFields, 'smartlabs_serial') || '',
    };
};

const joinDeviceField = (devices, picker) => {
    if (!Array.isArray(devices) || devices.length === 0) return '';
    return devices
        .map((device) => picker(mapSingleDeviceFields(device)))
        .filter(Boolean)
        .join(', ');
};

const getAllDeviceFields = (devices) => ({
    smartcardId: joinDeviceField(devices, (d) => d.smartcardId),
    settopboxId: joinDeviceField(devices, (d) => d.settopboxId),
    barcode: joinDeviceField(devices, (d) => d.barcode),
    clientId: joinDeviceField(devices, (d) => d.clientId),
    stbType: joinDeviceField(devices, (d) => d.stbType),
    deviceCount: Array.isArray(devices) ? devices.length : 0,
});

const getDeviceFields = (devices) => {
    const device = Array.isArray(devices) && devices.length > 0 ? devices[0] : null;
    return mapSingleDeviceFields(device);
};

const getAreaFromTags = (tags) => {
    if (!Array.isArray(tags)) return '';
    return tags.map((tag) => tag?.name).filter(Boolean).join(',');
};

const getBalance = (account) => {
    if (!account) return 0;
    const balance = account.balance;
    if (Array.isArray(balance)) return Number(balance[0]) || 0;
    return Number(balance) || 0;
};

const buildContactMatchAfterLookup = ({ search, atoll, island, tagId }) => {
    const match = {};
    if (atoll) match['contact.location.province'] = atoll;
    if (island) match['contact.location.city'] = island;
    if (tagId) match['contact.tags.id'] = tagId;
    if (search) {
        match.$or = [
            { 'contact.profile.name': { $regex: search, $options: 'i' } },
            { 'contact.account.number': { $regex: search, $options: 'i' } },
            { 'contact.profile.code': { $regex: search, $options: 'i' } },
        ];
    }
    return match;
};

const ACTIVE_SERVICE_STATES = ['EFFECTIVE', 'ACTIVE'];

// Only packages that are still EFFECTIVE now, and whose date window overlapped the filter range.
const buildActiveServiceElemMatch = (startTimestamp, endTimestamp) => ({
    state: 'EFFECTIVE',
    'service_terms.start_date': { $lte: endTimestamp },
    'service_terms.end_date': { $gte: startTimestamp },
});

const buildActiveServiceMatch = (startTimestamp, endTimestamp) => ({
    'services.state': 'EFFECTIVE',
    'services.service_terms.start_date': { $lte: endTimestamp },
    'services.service_terms.end_date': { $gte: startTimestamp },
});

const buildDisconnectedServiceElemMatch = (startTimestamp, endTimestamp) => ({
    state: 'NOT_EFFECTIVE',
    $or: [
        {
            last_deactivated_on: {
                $gte: startTimestamp,
                $lte: endTimestamp,
            },
        },
        {
            $and: [
                {
                    $or: [
                        { last_deactivated_on: { $exists: false } },
                        { last_deactivated_on: null },
                        { last_deactivated_on: 0 },
                    ],
                },
                {
                    'service_terms.end_date': {
                        $gte: startTimestamp,
                        $lte: endTimestamp,
                    },
                },
            ],
        },
    ],
});

const buildDisconnectedServiceMatch = (startTimestamp, endTimestamp) => ({
    'services.state': 'NOT_EFFECTIVE',
    $or: [
        {
            'services.last_deactivated_on': {
                $gte: startTimestamp,
                $lte: endTimestamp,
            },
        },
        {
            $and: [
                {
                    $or: [
                        { 'services.last_deactivated_on': { $exists: false } },
                        { 'services.last_deactivated_on': null },
                        { 'services.last_deactivated_on': 0 },
                    ],
                },
                {
                    'services.service_terms.end_date': {
                        $gte: startTimestamp,
                        $lte: endTimestamp,
                    },
                },
            ],
        },
    ],
});

const buildGroupedActivePipeline = ({
    startTimestamp,
    endTimestamp,
    search,
    atoll,
    island,
    tagId,
}) => {
    const pipeline = [
        {
            $match: {
                services: {
                    $elemMatch: buildActiveServiceElemMatch(startTimestamp, endTimestamp),
                },
            },
        },
        { $unwind: '$services' },
        { $match: buildActiveServiceMatch(startTimestamp, endTimestamp) },
        {
            $group: {
                _id: '$contact_id',
                services: {
                    $push: {
                        product_name: '$services.product.name',
                        state: '$services.state',
                        price: '$services.price_terms.price',
                        start_date: '$services.service_terms.start_date',
                        end_date: '$services.service_terms.end_date',
                        rated_up_to_date: '$services.rated_up_to_date',
                        last_activated_on: '$services.last_activated_on',
                        last_deactivated_on: '$services.last_deactivated_on',
                    },
                },
            },
        },
        {
            $lookup: {
                from: 'ContactProfiles',
                localField: '_id',
                foreignField: 'contact_id',
                as: 'contact',
                pipeline: [{ $project: CONTACT_PROJECTION }],
            },
        },
        { $unwind: '$contact' },
    ];

    const contactMatch = buildContactMatchAfterLookup({ search, atoll, island, tagId });
    if (Object.keys(contactMatch).length > 0) {
        pipeline.push({ $match: contactMatch });
    }

    pipeline.push({ $sort: { 'contact.account.number': 1 } });
    return pipeline;
};

const buildGroupedDisconnectedPipeline = ({
    startTimestamp,
    endTimestamp,
    search,
    atoll,
    island,
}) => {
    const pipeline = [
        {
            $match: {
                services: {
                    $not: {
                        $elemMatch: { state: { $in: ACTIVE_SERVICE_STATES } },
                    },
                },
            },
        },
        {
            $match: {
                services: {
                    $elemMatch: buildDisconnectedServiceElemMatch(startTimestamp, endTimestamp),
                },
            },
        },
        { $unwind: '$services' },
        { $match: buildDisconnectedServiceMatch(startTimestamp, endTimestamp) },
        {
            $group: {
                _id: '$contact_id',
                services: {
                    $push: {
                        product_name: '$services.product.name',
                        price: '$services.price_terms.price',
                        start_date: '$services.service_terms.start_date',
                        end_date: '$services.service_terms.end_date',
                        rated_up_to_date: '$services.rated_up_to_date',
                        last_activated_on: '$services.last_activated_on',
                        last_deactivated_on: '$services.last_deactivated_on',
                    },
                },
            },
        },
        {
            $lookup: {
                from: 'ContactProfiles',
                localField: '_id',
                foreignField: 'contact_id',
                as: 'contact',
                pipeline: [{ $project: CONTACT_PROJECTION }],
            },
        },
        { $unwind: '$contact' },
    ];

    const contactMatch = buildContactMatchAfterLookup({ search, atoll, island });
    if (Object.keys(contactMatch).length > 0) {
        pipeline.push({ $match: contactMatch });
    }

    pipeline.push({ $sort: { 'contact.account.number': 1 } });
    return pipeline;
};

const buildGroupedServicePipeline = ({
    reportType,
    startTimestamp,
    endTimestamp,
    search,
    atoll,
    island,
    tagId,
}) => {
    if (reportType === 'disconnected') {
        return buildGroupedDisconnectedPipeline({
            startTimestamp,
            endTimestamp,
            search,
            atoll,
            island,
        });
    }

    return buildGroupedActivePipeline({
        startTimestamp,
        endTimestamp,
        search,
        atoll,
        island,
        tagId,
    });
};

const mapGroupedEntry = (row) => ({
    contact_id: row._id,
    account: row.contact?.account,
    profile: row.contact?.profile,
    location: row.contact?.location || {},
    custom_fields: row.contact?.custom_fields || [],
    tags: row.contact?.tags || [],
    phone: row.contact?.phone,
    devices: row.devices || [],
    services: row.services || [],
});

const mapActiveSubscriptionRow = (entry) => {
    const devices = getAllDeviceFields(entry.devices);
    const packages = [];
    const prices = [];
    let priceSum = 0;
    const subscribedDates = [];
    const disconnectionDates = [];

    entry.services.forEach((service) => {
        packages.push(service?.product_name || '');
        const price = Number(service?.price) || 0;
        prices.push(price);
        priceSum += price;
        subscribedDates.push(formatLegacyDateOnly(service?.start_date));
        disconnectionDates.push(formatLegacyDateOnly(service?.rated_up_to_date || service?.end_date));
    });

    return {
        Account: entry.account?.number || '',
        Name: entry.profile?.name || '',
        'Contact Code': entry.profile?.code || '',
        NIC: getCustomField(entry.custom_fields, 'id_number') || getCustomField(entry.custom_fields, 'id _number'),
        'Customer Type': entry.profile?.type || '',
        'Customers dealer': getCustomField(entry.custom_fields, 'service_provider'),
        'Device Count': devices.deviceCount,
        'Smartcard ID': devices.smartcardId,
        'Settopbox ID': devices.settopboxId,
        Barcode: devices.barcode,
        'Client ID': devices.clientId || getCustomField(entry.custom_fields, 'customer_code'),
        'STB Type': devices.stbType,
        'Available credit': getBalance(entry.account),
        Contact: normalizePhone(entry.phone),
        Area: getAreaFromTags(entry.tags),
        Atoll: entry.location?.province || '',
        Island: entry.location?.city || '',
        Ward: entry.location?.address_line1 || '',
        Street: entry.location?.address_line2 || '',
        'Inst. Address': entry.location?.address_name || '',
        Floor: getCustomField(entry.custom_fields, 'floor'),
        Apartment: getCustomField(entry.custom_fields, 'apartment'),
        Packages: packages.join(','),
        'Package price': prices.join(','),
        'Price Sum': priceSum,
        'Subscribed dates': subscribedDates.join(','),
        'Disconnection dates': disconnectionDates.join(','),
        'Registered date': formatLegacyDate(entry.profile?.registration_date),
    };
};

const mapDisconnectedRow = (entry) => {
    const devices = getDeviceFields(entry.devices);
    const sortedServices = [...entry.services].sort((a, b) => {
        const aDate = Number(a?.start_date || a?.last_activated_on || 0);
        const bDate = Number(b?.start_date || b?.last_activated_on || 0);
        return aDate - bDate;
    });

    const base = sortedServices[0];
    const addon = sortedServices.slice(1);

    return {
        Account: entry.account?.number || '',
        Name: entry.profile?.name || '',
        NIC: getCustomField(entry.custom_fields, 'id_number') || getCustomField(entry.custom_fields, 'id _number'),
        'Customer Dealer': getCustomField(entry.custom_fields, 'service_provider'),
        'Customer Type': entry.profile?.type || '',
        'Smartcard ID': devices.smartcardId,
        'Settopbox ID': devices.settopboxId,
        Barcode: devices.barcode,
        'Client ID': devices.clientId || getCustomField(entry.custom_fields, 'customer_code'),
        'STB Type': devices.stbType,
        'Available credit': getBalance(entry.account),
        Contact: normalizePhone(entry.phone),
        Area: getAreaFromTags(entry.tags),
        Atoll: entry.location?.province || '',
        Island: entry.location?.city || '',
        Ward: entry.location?.address_line1 || '',
        Street: entry.location?.address_line2 || '',
        'Inst. Address': entry.location?.address_name || '',
        Floor: getCustomField(entry.custom_fields, 'floor'),
        Apartment: getCustomField(entry.custom_fields, 'apartment'),
        'Base package': base?.product_name || '',
        'Base last active date': formatCsvDate(base?.last_deactivated_on || base?.last_activated_on || base?.end_date),
        'Addon package': addon.map((service) => service?.product_name).filter(Boolean).join(','),
        'Addon last active date': addon.map((service) => formatCsvDate(
            service?.last_deactivated_on || service?.last_activated_on || service?.end_date
        )).filter(Boolean).join(','),
        'Registered date': formatCsvDate(entry.profile?.registration_date),
    };
};

const groupedCsvCache = new Map();
const GROUPED_CSV_TTL_MS = 10 * 60 * 1000;

const groupedCsvCacheKey = (filters, reportType) => JSON.stringify({
    reportType,
    startDate: filters.startDate || '',
    endDate: filters.endDate || '',
    search: filters.search || '',
    atoll: filters.atoll || '',
    island: filters.island || '',
    tagId: filters.tagId || '',
});

const contactMatchesFilters = (contact, { search, atoll, island, tagId }) => {
    if (!contact) return false;
    if (atoll && contact.location?.province !== atoll) return false;
    if (island && contact.location?.city !== island) return false;
    if (tagId && !(contact.tags || []).some((tag) => tag?.id === tagId)) return false;
    if (search) {
        const term = String(search).trim().toLowerCase();
        if (term) {
            const haystack = [
                contact.profile?.name,
                contact.account?.number,
                contact.profile?.code,
            ].map((value) => String(value || '').toLowerCase());
            if (!haystack.some((value) => value.includes(term))) return false;
        }
    }
    return true;
};

const fetchGroupedServiceReportCsv = async (filters, reportType, mapRow) => {
    const cacheKey = groupedCsvCacheKey(filters, reportType);
    const cached = groupedCsvCache.get(cacheKey);
    if (cached && Date.now() - cached.at < GROUPED_CSV_TTL_MS) {
        return cached.payload;
    }

    const { startTimestamp, endTimestamp } = getDateRangeTimestamps(filters.startDate, filters.endDate);
    const pipeline = buildGroupedServicePipeline({
        reportType,
        startTimestamp,
        endTimestamp,
        search: '',
        atoll: '',
        island: '',
        tagId: '',
    }).filter((stage) => {
        if (stage.$lookup || stage.$sort) return false;
        if (stage.$unwind === '$contact' || stage.$unwind?.path === '$contact') return false;
        if (stage.$match && (stage.$match.$or || stage.$match['contact.location.province'] || stage.$match['contact.location.city'] || stage.$match['contact.tags.id'])) {
            return false;
        }
        return true;
    });

    await ensureSnapshotReady();
    const grouped = await mongoose.connection.db.collection('Subscriptions')
        .aggregate(pipeline, AGG_OPTS).toArray();
    const contactIds = grouped.map((row) => row._id).filter(Boolean);
    const [contacts, devices] = await Promise.all([
        loadContactsByIds(contactIds),
        loadDevicesByOwnerIds(contactIds),
    ]);

    const tagId = reportType === 'active' ? String(filters.tagId || '').trim() : '';
    const results = grouped
        .map((row) => ({
            ...row,
            contact: contacts.get(row._id) || null,
            devices: devices.get(row._id) || [],
        }))
        .filter((row) => contactMatchesFilters(row.contact, {
            search: filters.search,
            atoll: filters.atoll,
            island: filters.island,
            tagId,
        }))
        .sort((a, b) => String(a.contact?.account?.number || '').localeCompare(
            String(b.contact?.account?.number || ''),
            undefined,
            { numeric: true }
        ))
        .map((row) => mapRow(mapGroupedEntry(row)));

    const payload = { isCsv: true, csv: parse(results), data: results };
    groupedCsvCache.set(cacheKey, { at: Date.now(), payload });
    return payload;
};

const fetchGroupedServiceReport = async (filters, reportType, mapRow) => {
    requireDateRange(filters.startDate, filters.endDate);
    const { startTimestamp, endTimestamp } = getDateRangeTimestamps(filters.startDate, filters.endDate);
    const page = parseInt(filters.page, 10) || 1;
    const limit = parseInt(filters.limit, 10) || 10;
    const isCsv = filters.format === 'csv';

    const basePipeline = buildGroupedServicePipeline({
        reportType,
        startTimestamp,
        endTimestamp,
        search: filters.search,
        atoll: filters.atoll,
        island: filters.island,
        tagId: reportType === 'active' ? String(filters.tagId || '').trim() : '',
    });

    const deviceLookup = reportType === 'active' ? ALL_DEVICES_LOOKUP : DEVICE_LOOKUP;

    if (isCsv) {
        return fetchGroupedServiceReportCsv(filters, reportType, mapRow);
    }

    const skip = (page - 1) * limit;
    const pipeline = [
        ...basePipeline,
        {
            $facet: {
                meta: [{ $count: 'total' }],
                data: [
                    { $skip: skip },
                    { $limit: limit },
                    deviceLookup,
                ],
            },
        },
    ];

    const [facetResult] = await mongoose.connection.db.collection('Subscriptions')
        .aggregate(pipeline, AGG_OPTS).toArray();

    const total = facetResult?.meta?.[0]?.total || 0;
    const results = (facetResult?.data || []).map((row) => mapRow(mapGroupedEntry(row)));

    return {
        isCsv: false,
        data: results,
        pagination: {
            totalItems: total,
            totalPages: Math.ceil(total / limit) || 1,
            currentPage: page,
            pageSize: limit,
        },
    };
};

const exportActiveSubscriptionReport = async (filters) => {
    assertMongoConnected();
    return fetchGroupedServiceReport(filters, 'active', mapActiveSubscriptionRow);
};

const exportDisconnectedReport = async (filters) => {
    assertMongoConnected();
    return fetchGroupedServiceReport(filters, 'disconnected', mapDisconnectedRow);
};

const exportNewConnectionReport = async (filters) => {
    assertMongoConnected();
    requireDateRange(filters.startDate, filters.endDate);
    const { startTimestamp, endTimestamp } = getDateRangeTimestamps(filters.startDate, filters.endDate);
    const page = parseInt(filters.page, 10) || 1;
    const limit = parseInt(filters.limit, 10) || 10;
    const isCsv = filters.format === 'csv';

    const matchStage = {
        'profile.registration_date': {
            $gte: startTimestamp,
            $lte: endTimestamp,
        },
    };

    if (filters.atoll) matchStage['location.province'] = filters.atoll;
    if (filters.island) matchStage['location.city'] = filters.island;
    if (filters.search) {
        matchStage.$or = [
            { 'profile.name': { $regex: filters.search, $options: 'i' } },
            { 'account.number': { $regex: filters.search, $options: 'i' } },
            { 'profile.code': { $regex: filters.search, $options: 'i' } },
        ];
    }

    const basePipeline = [
        { $match: matchStage },
        { $sort: { 'profile.registration_date': -1 } },
        { $project: CONTACT_PROJECTION },
    ];

    if (isCsv) {
        const pipeline = [
            ...basePipeline,
            {
                $lookup: {
                    from: 'Devices',
                    let: { cid: '$contact_id' },
                    pipeline: [
                        { $match: { $expr: { $eq: ['$ownership.id', '$$cid'] } } },
                        { $limit: 1 },
                        {
                            $project: {
                                electronic_id: 1,
                                serial_number: 1,
                                'provisioning.serial_number': 1,
                                'product.name': 1,
                                custom_fields: 1,
                            },
                        },
                    ],
                    as: 'devices',
                },
            },
        ];
        const contacts = await mongoose.connection.db.collection('ContactProfiles')
            .aggregate(pipeline, AGG_OPTS).toArray();
        const results = contacts.map((contact) => {
            const devices = getDeviceFields(contact.devices);
            return {
                'Cust code': contact.profile?.code || '',
                'Account no': contact.account?.number || '',
                Name: contact.profile?.name || '',
                NIC: getCustomField(contact.custom_fields, 'id_number') || getCustomField(contact.custom_fields, 'id _number'),
                Contact: normalizePhone(contact.phone),
                Atoll: contact.location?.province || '',
                Island: contact.location?.city || '',
                Ward: contact.location?.address_line1 || '',
                Street: contact.location?.address_line2 || '',
                'Inst. Address': contact.location?.address_name || '',
                Area: getAreaFromTags(contact.tags),
                Type: contact.profile?.type || '',
                'Registered date': formatCsvDate(contact.profile?.registration_date),
                Dealer: getCustomField(contact.custom_fields, 'service_provider'),
                'Smart Card': devices.smartcardId,
                'STB number': devices.settopboxId,
                Barcode: devices.barcode,
                'Client ID': devices.clientId || getCustomField(contact.custom_fields, 'customer_code'),
                'SmartLabs ID': devices.smartLabsId,
                'SmartLabs Serial': devices.smartLabsSerial,
                'STB type': devices.stbType,
                'Created user': contact.submited_by_user_name || contact.created_by_user_name || '',
            };
        });
        return { isCsv: true, csv: parse(results), data: results };
    }

    const skip = (page - 1) * limit;
    const pipeline = [
        ...basePipeline,
        {
            $facet: {
                meta: [{ $count: 'total' }],
                data: [
                    { $skip: skip },
                    { $limit: limit },
                    {
                        $lookup: {
                            from: 'Devices',
                            let: { cid: '$contact_id' },
                            pipeline: [
                                { $match: { $expr: { $eq: ['$ownership.id', '$$cid'] } } },
                                { $limit: 1 },
                                {
                                    $project: {
                                        electronic_id: 1,
                                        serial_number: 1,
                                        'provisioning.serial_number': 1,
                                        'product.name': 1,
                                        custom_fields: 1,
                                    },
                                },
                            ],
                            as: 'devices',
                        },
                    },
                ],
            },
        },
    ];

    const [facetResult] = await mongoose.connection.db.collection('ContactProfiles')
        .aggregate(pipeline, AGG_OPTS).toArray();

    const total = facetResult?.meta?.[0]?.total || 0;
    const results = (facetResult?.data || []).map((contact) => {
        const devices = getDeviceFields(contact.devices);
        return {
            'Cust code': contact.profile?.code || '',
            'Account no': contact.account?.number || '',
            Name: contact.profile?.name || '',
            NIC: getCustomField(contact.custom_fields, 'id_number') || getCustomField(contact.custom_fields, 'id _number'),
            Contact: normalizePhone(contact.phone),
            Atoll: contact.location?.province || '',
            Island: contact.location?.city || '',
            Ward: contact.location?.address_line1 || '',
            Street: contact.location?.address_line2 || '',
            'Inst. Address': contact.location?.address_name || '',
            Area: getAreaFromTags(contact.tags),
            Type: contact.profile?.type || '',
            'Registered date': formatCsvDate(contact.profile?.registration_date),
            Dealer: getCustomField(contact.custom_fields, 'service_provider'),
            'Smart Card': devices.smartcardId,
            'STB number': devices.settopboxId,
            Barcode: devices.barcode,
            'Client ID': devices.clientId || getCustomField(contact.custom_fields, 'customer_code'),
            'SmartLabs ID': devices.smartLabsId,
            'SmartLabs Serial': devices.smartLabsSerial,
            'STB type': devices.stbType,
            'Created user': contact.submited_by_user_name || contact.created_by_user_name || '',
        };
    });

    return {
        isCsv: false,
        data: results,
        pagination: {
            totalItems: total,
            totalPages: Math.ceil(total / limit) || 1,
            currentPage: page,
            pageSize: limit,
        },
    };
};

const findContactIdsByAccountSearch = async (search) => {
    const regex = { $regex: escapeRegex(search.trim()), $options: 'i' };
    return mongoose.connection.db.collection('ContactProfiles').distinct('contact_id', {
        $or: [
            { 'account.number': regex },
            { 'profile.name': regex },
            { 'profile.code': regex },
        ],
    });
};

const exportSubscriptionStateReport = async (filters) => {
    assertMongoConnected();
    const page = parseInt(filters.page, 10) || 1;
    const limit = parseInt(filters.limit, 10) || 10;
    const isCsv = filters.format === 'csv';

    const pipeline = [];
    if (filters.search && filters.search.trim()) {
        const contactIds = await findContactIdsByAccountSearch(filters.search);
        pipeline.push({ $match: { contact_id: { $in: contactIds } } });
    }

    pipeline.push(
        {
            $project: {
                contact_id: 1,
                isEffective: { $in: ['EFFECTIVE', { $ifNull: ['$services.state', []] }] },
                lastActive: {
                    $max: {
                        $map: {
                            input: {
                                $filter: {
                                    input: { $ifNull: ['$services', []] },
                                    as: 's',
                                    cond: { $ne: ['$$s.state', 'DRAFT'] },
                                },
                            },
                            as: 's',
                            in: {
                                $cond: [
                                    { $eq: ['$$s.state', 'EFFECTIVE'] },
                                    { $ifNull: ['$$s.rated_up_to_date', '$$s.service_terms.end_date'] },
                                    {
                                        $ifNull: [
                                            '$$s.latest_not_effective_date',
                                            { $ifNull: ['$$s.rated_up_to_date', '$$s.service_terms.end_date'] },
                                        ],
                                    },
                                ],
                            },
                        },
                    },
                },
            },
        },
        {
            $group: {
                _id: '$contact_id',
                isEffective: { $max: '$isEffective' },
                lastActive: { $max: '$lastActive' },
            },
        },
    );

    if (filters.state === 'EFFECTIVE') {
        pipeline.push({ $match: { isEffective: true } });
    } else if (filters.state === 'NOT_EFFECTIVE') {
        pipeline.push({ $match: { isEffective: false } });
    }

    pipeline.push({ $sort: { _id: 1 } });

    const accountLookup = [
        {
            $lookup: {
                from: 'ContactProfiles',
                localField: '_id',
                foreignField: 'contact_id',
                pipeline: [{ $project: { _id: 0, 'account.number': 1, 'tags.name': 1 } }],
                as: 'contact',
            },
        },
    ];

    const mapRow = (row) => ({
        'Account Number': row.contact?.[0]?.account?.number || '',
        State: row.isEffective ? 'EFFECTIVE' : 'NOT EFFECTIVE',
        'Last Active Date': formatMaldivesDate(row.lastActive),
        Tags: getAreaFromTags(row.contact?.[0]?.tags),
    });

    if (isCsv) {
        const rows = await mongoose.connection.db.collection('Subscriptions')
            .aggregate([...pipeline, ...accountLookup], AGG_OPTS).toArray();
        const results = rows.map(mapRow);
        return {
            isCsv: true,
            csv: parse(results, { fields: ['Account Number', 'State', 'Last Active Date', 'Tags'] }),
            data: results,
        };
    }

    const [facetResult] = await mongoose.connection.db.collection('Subscriptions')
        .aggregate([
            ...pipeline,
            {
                $facet: {
                    meta: [{ $count: 'total' }],
                    data: [{ $skip: (page - 1) * limit }, { $limit: limit }, ...accountLookup],
                },
            },
        ], AGG_OPTS).toArray();

    const total = facetResult?.meta?.[0]?.total || 0;
    return {
        isCsv: false,
        data: (facetResult?.data || []).map(mapRow),
        pagination: {
            totalItems: total,
            totalPages: Math.ceil(total / limit) || 1,
            currentPage: page,
            pageSize: limit,
        },
    };
};

let contactTagCache = { at: 0, tags: null };
const CONTACT_TAG_CACHE_MS = 10 * 60 * 1000;

const listContactTags = async () => {
    assertMongoConnected();
    if (contactTagCache.tags && Date.now() - contactTagCache.at < CONTACT_TAG_CACHE_MS) {
        return contactTagCache.tags;
    }

    const rows = await mongoose.connection.db.collection('ContactProfiles').aggregate([
        { $match: { 'tags.0': { $exists: true } } },
        { $unwind: '$tags' },
        { $match: { 'tags.id': { $type: 'string', $ne: '' }, 'tags.name': { $type: 'string', $ne: '' } } },
        { $group: { _id: { id: '$tags.id', name: '$tags.name' }, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $group: { _id: '$_id.id', name: { $first: '$_id.name' } } },
        { $sort: { name: 1 } },
    ], AGG_OPTS).toArray();

    const tags = rows
        .map((row) => ({ id: row._id, name: row.name }))
        .filter((tag) => tag.id && tag.name);
    contactTagCache = { at: Date.now(), tags };
    return tags;
};

module.exports = {
    exportActiveSubscriptionReport,
    exportDisconnectedReport,
    exportNewConnectionReport,
    exportSubscriptionStateReport,
    listContactTags,
};
