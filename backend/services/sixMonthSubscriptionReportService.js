const mongoose = require('mongoose');
const { parse } = require('json2csv');
const { isMongoConnected } = require('../config/db');

const AGG_OPTS = { maxTimeMS: 600000, allowDiskUse: true };
const CACHE_TTL_MS = 10 * 60 * 1000;
const FIFA = /fifa/i;
const MALDIVES_OFFSET_SECONDS = 5 * 3600;

const CATEGORY_NO_SUBSCRIPTION = 'NO_SUBSCRIPTION';
const CATEGORY_NOT_EFFECTIVE = 'NOT_EFFECTIVE_6_MONTHS';
const CATEGORY_FIFA_ONLY = 'FIFA_ONLY';

const CATEGORY_LABELS = {
    [CATEGORY_NO_SUBSCRIPTION]: 'No subscription',
    [CATEGORY_NOT_EFFECTIVE]: 'Not effective for past 6 months',
    [CATEGORY_FIFA_ONLY]: 'FIFA only',
};

const CSV_FIELDS = [
    'Category',
    'Account Number',
    'Name',
    'Customer Code',
    'Phone',
    'Account Status',
    'Account Balance',
    'Effective In Past 6 Months',
    'Last Active Date',
    'Last Package',
    'Packages',
    'Atoll',
    'Island',
];

let cache = { builtAt: 0, rows: null, window: null, pending: null };

const assertMongoConnected = () => {
    if (!isMongoConnected()) {
        const err = new Error('MongoDB is not connected. This report requires CRM MongoDB.');
        err.statusCode = 503;
        throw err;
    }
};

const sixMonthWindow = () => {
    const maldivesNow = new Date(Date.now() + MALDIVES_OFFSET_SECONDS * 1000);
    const endMs = Date.UTC(maldivesNow.getUTCFullYear(), maldivesNow.getUTCMonth(), maldivesNow.getUTCDate());
    const startDate = new Date(endMs);
    startDate.setUTCMonth(startDate.getUTCMonth() - 6);
    return {
        start: Math.floor(startDate.getTime() / 1000),
        end: Math.floor(endMs / 1000),
    };
};

const formatDate = (ts) => {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    return new Date((n + MALDIVES_OFFSET_SECONDS) * 1000).toISOString().slice(0, 10);
};

const toNumber = (value) => {
    if (value == null || value === '') return 0;
    const n = Number(value.toString());
    return Number.isFinite(n) ? n : 0;
};

const phoneOf = (phone) => {
    if (Array.isArray(phone)) return phone.map(phoneOf).filter(Boolean).join(', ');
    if (phone && typeof phone === 'object') return phone.number || phone.value || '';
    return phone == null ? '' : String(phone);
};

const nameOf = (doc) => {
    const person = `${doc?.demographics?.first_name || ''} ${doc?.demographics?.last_name || ''}`.trim();
    return person || doc?.profile?.name || '';
};

const wasEffectiveInWindow = (service, window) => {
    const start = Number(service.start) || 0;
    if (start > window.end) return false;
    if (service.state === 'EFFECTIVE' || service.state === 'PAUSED') return true;
    const last = Number(service.lastActive) || 0;
    return last >= window.start;
};

const loadServicesByContact = async () => {
    const rows = await mongoose.connection.db.collection('Subscriptions').aggregate([
        {
            $project: {
                _id: 0,
                contact_id: 1,
                services: {
                    $map: {
                        input: {
                            $filter: {
                                input: { $ifNull: ['$services', []] },
                                as: 's',
                                cond: {
                                    $and: [
                                        { $ne: ['$$s.state', 'DRAFT'] },
                                        { $gt: [{ $ifNull: ['$$s.product.name', ''] }, ''] },
                                    ],
                                },
                            },
                        },
                        as: 's',
                        in: {
                            name: '$$s.product.name',
                            state: '$$s.state',
                            start: { $ifNull: ['$$s.service_terms.start_date', '$$s.first_activation_date'] },
                            lastActive: {
                                $ifNull: [
                                    '$$s.latest_not_effective_date',
                                    {
                                        $ifNull: [
                                            '$$s.rated_up_to_date',
                                            { $ifNull: ['$$s.service_terms.end_date', '$$s.first_activation_date'] },
                                        ],
                                    },
                                ],
                            },
                        },
                    },
                },
            },
        },
        { $group: { _id: '$contact_id', serviceLists: { $push: '$services' } } },
    ], AGG_OPTS).toArray();

    const byContact = new Map();
    rows.forEach((row) => {
        byContact.set(row._id, (row.serviceLists || []).flat().filter((service) => service?.name));
    });
    return byContact;
};

const loadActiveContacts = async () => {
    const collection = mongoose.connection.db.collection('ContactProfiles');
    const filter = { 'account.life_cycle_state': 'ACTIVE' };
    const projection = {
        _id: 0,
        contact_id: 1,
        phone: 1,
        'account.number': 1,
        'account.life_cycle_state': 1,
        'account.balance': 1,
        'profile.code': 1,
        'profile.name': 1,
        'demographics.first_name': 1,
        'demographics.last_name': 1,
        'location.province': 1,
        'location.city': 1,
    };
    try {
        return await collection.find(filter, { projection, hint: 'idx_account_status_number' }).toArray();
    } catch (error) {
        return collection.find(filter, { projection }).toArray();
    }
};

const buildRows = async () => {
    const window = sixMonthWindow();
    const [servicesByContact, contacts] = await Promise.all([
        loadServicesByContact(),
        loadActiveContacts(),
    ]);

    const rows = [];
    contacts.forEach((contact) => {
        const services = servicesByContact.get(contact.contact_id) || [];
        const fifaOnly = services.length > 0 && services.every((service) => FIFA.test(service.name));
        const effective = services.some((service) => wasEffectiveInWindow(service, window));
        let category = '';
        if (fifaOnly) category = CATEGORY_FIFA_ONLY;
        else if (services.length === 0) category = CATEGORY_NO_SUBSCRIPTION;
        else if (!effective) category = CATEGORY_NOT_EFFECTIVE;
        if (!category) return;

        const lastActive = services.reduce((max, service) => Math.max(max, Number(service.lastActive) || 0), 0);
        const lastPackages = [...new Set(
            services
                .filter((service) => lastActive > 0 && (Number(service.lastActive) || 0) === lastActive)
                .map((service) => service.name)
        )];

        rows.push({
            category,
            Category: CATEGORY_LABELS[category],
            'Account Number': contact.account?.number || '',
            Name: nameOf(contact),
            'Customer Code': contact.profile?.code == null ? '' : String(contact.profile.code),
            Phone: phoneOf(contact.phone),
            'Account Status': contact.account?.life_cycle_state || '',
            'Account Balance': toNumber(contact.account?.balance).toFixed(2),
            'Effective In Past 6 Months': effective ? 'Yes' : 'No',
            'Last Active Date': formatDate(lastActive),
            'Last Package': lastPackages.join(' | '),
            Packages: [...new Set(services.map((service) => service.name))].join(' | '),
            Atoll: contact.location?.province || '',
            Island: contact.location?.city || '',
        });
    });

    rows.sort((a, b) => a.Category.localeCompare(b.Category)
        || String(a['Account Number']).localeCompare(String(b['Account Number']), undefined, { numeric: true }));

    return { rows, window };
};

const getRows = async (refresh) => {
    const fresh = cache.rows && Date.now() - cache.builtAt < CACHE_TTL_MS;
    if (fresh && !refresh) return cache;
    if (cache.pending) return cache.pending;

    cache.pending = buildRows()
        .then((result) => {
            cache = { builtAt: Date.now(), rows: result.rows, window: result.window, pending: null };
            return cache;
        })
        .catch((error) => {
            cache.pending = null;
            throw error;
        });
    return cache.pending;
};

const exportSixMonthSubscriptionReport = async (filters = {}) => {
    assertMongoConnected();
    const page = Math.max(1, parseInt(filters.page, 10) || 1);
    const limit = Math.max(1, Math.min(parseInt(filters.limit, 10) || 20, 200));
    const built = await getRows(filters.refresh === 'true' || filters.refresh === true);
    const allRows = built.rows;

    let rows = allRows;
    if (CATEGORY_LABELS[filters.category]) {
        rows = rows.filter((row) => row.category === filters.category);
    }
    const search = String(filters.search || '').trim().toLowerCase();
    if (search) {
        rows = rows.filter((row) => (
            row['Account Number'].toLowerCase().includes(search)
            || row.Name.toLowerCase().includes(search)
            || row['Customer Code'].toLowerCase().includes(search)
            || String(row.Phone).toLowerCase().includes(search)
        ));
    }

    const balanceOf = (row) => Number(row['Account Balance']) || 0;
    const withCredit = rows.filter((row) => balanceOf(row) <= -0.01).length;
    const withAmountDue = rows.filter((row) => balanceOf(row) >= 0.01).length;
    const balanceFilter = String(filters.balance || '').trim().toLowerCase();
    if (balanceFilter === 'has_balance') {
        rows = rows.filter((row) => Math.abs(balanceOf(row)) >= 0.01);
    } else if (balanceFilter === 'credit') {
        rows = rows.filter((row) => balanceOf(row) <= -0.01);
    } else if (balanceFilter === 'due') {
        rows = rows.filter((row) => balanceOf(row) >= 0.01);
    } else if (balanceFilter === 'zero') {
        rows = rows.filter((row) => Math.abs(balanceOf(row)) < 0.01);
    }

    const summary = {
        windowStart: formatDate(built.window.start),
        windowEnd: formatDate(built.window.end),
        [CATEGORY_NO_SUBSCRIPTION]: allRows.filter((row) => row.category === CATEGORY_NO_SUBSCRIPTION).length,
        [CATEGORY_NOT_EFFECTIVE]: allRows.filter((row) => row.category === CATEGORY_NOT_EFFECTIVE).length,
        [CATEGORY_FIFA_ONLY]: allRows.filter((row) => row.category === CATEGORY_FIFA_ONLY).length,
        withBalance: withCredit + withAmountDue,
        withCredit,
        withAmountDue,
        generatedAt: new Date(built.builtAt).toISOString(),
    };
    const strip = ({ category, ...rest }) => rest;

    if (filters.format === 'csv') {
        return { isCsv: true, csv: parse(rows.map(strip), { fields: CSV_FIELDS }) };
    }

    return {
        isCsv: false,
        data: rows.slice((page - 1) * limit, page * limit).map(strip),
        summary,
        pagination: {
            totalItems: rows.length,
            totalPages: Math.ceil(rows.length / limit) || 1,
            currentPage: page,
            pageSize: limit,
        },
    };
};

module.exports = {
    exportSixMonthSubscriptionReport,
    CATEGORY_NO_SUBSCRIPTION,
    CATEGORY_NOT_EFFECTIVE,
    CATEGORY_FIFA_ONLY,
};
