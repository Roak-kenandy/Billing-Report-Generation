const mongoose = require('mongoose');
const { isMongoConnected } = require('../config/db');
const { ensureSnapshotReady, isSnapshotReady, getAllContacts } = require('../utils/crmSnapshotCache');

const AGG_OPTS = { maxTimeMS: 600000, allowDiskUse: true };
const ACCOUNT_STATES = ['ACTIVE', 'TERMINATED'];

const CSV_FIELDS = [
    'Account Number',
    'Name',
    'Customer Code',
    'Phone',
    'Account Status',
    'Tags',
    'Account Balance',
    'Sales Model',
    'Atoll',
    'Island',
    'Has Subscription',
    'Active End Date',
    'Last Package',
];

const assertMongoConnected = () => {
    if (!isMongoConnected()) {
        const err = new Error('MongoDB is not connected. This report requires CRM MongoDB.');
        err.statusCode = 503;
        throw err;
    }
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const resolveStatus = (status) => {
    const normalized = String(status || 'ACTIVE').trim().toUpperCase();
    if (normalized !== 'ALL' && !ACCOUNT_STATES.includes(normalized)) {
        const err = new Error('Account status must be ACTIVE, TERMINATED, or ALL.');
        err.statusCode = 400;
        throw err;
    }
    return normalized;
};

const buildMatch = (search, status) => {
    const match = {
        'account.life_cycle_state': status === 'ALL' ? { $in: ACCOUNT_STATES } : status,
    };
    const term = String(search || '').trim();
    if (!term) return match;

    const regex = new RegExp(escapeRegex(term), 'i');
    match.$or = [
        { 'account.number': regex },
        { 'profile.code': regex },
        { phone: regex },
        { 'demographics.first_name': regex },
        { 'demographics.last_name': regex },
        { 'profile.name': regex },
    ];
    return match;
};

const projectStage = {
    $project: {
        _id: 0,
        'Account Number': { $ifNull: ['$account.number', ''] },
        Name: {
            $let: {
                vars: {
                    personName: {
                        $trim: {
                            input: {
                                $concat: [
                                    { $ifNull: ['$demographics.first_name', ''] },
                                    ' ',
                                    { $ifNull: ['$demographics.last_name', ''] },
                                ],
                            },
                        },
                    },
                },
                in: {
                    $cond: [
                        { $eq: ['$$personName', ''] },
                        { $ifNull: ['$profile.name', ''] },
                        '$$personName',
                    ],
                },
            },
        },
        'Customer Code': { $ifNull: [{ $toString: '$profile.code' }, ''] },
        Phone: {
            $cond: [
                { $isArray: '$phone' },
                {
                    $reduce: {
                        input: '$phone',
                        initialValue: '',
                        in: {
                            $concat: [
                                '$$value',
                                { $cond: [{ $eq: ['$$value', ''] }, '', ', '] },
                                { $ifNull: [{ $toString: '$$this' }, ''] },
                            ],
                        },
                    },
                },
                { $ifNull: [{ $toString: '$phone' }, ''] },
            ],
        },
        'Account Status': { $ifNull: ['$account.life_cycle_state', ''] },
        Tags: {
            $reduce: {
                input: { $ifNull: ['$tags', []] },
                initialValue: '',
                in: {
                    $concat: [
                        '$$value',
                        { $cond: [{ $eq: ['$$value', ''] }, '', ', '] },
                        { $ifNull: ['$$this.name', ''] },
                    ],
                },
            },
        },
        'Account Balance': {
            $convert: {
                input: '$account.balance',
                to: 'double',
                onError: 0,
                onNull: 0,
            },
        },
        'Sales Model': { $ifNull: ['$sales_model.name', ''] },
        Atoll: { $ifNull: ['$location.province', ''] },
        Island: { $ifNull: ['$location.city', ''] },
        contact_id: 1,
    },
};

const formatDate = (ts) => {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    return new Date((n + 5 * 3600) * 1000).toISOString().slice(0, 10);
};

const activationSummary = (docs) => {
    const activeServices = [];
    (docs || []).forEach((doc) => {
        (doc.services || []).forEach((service) => {
            if (String(service?.state || '').toUpperCase() !== 'EFFECTIVE') return;
            activeServices.push(service);
        });
    });

    if (!activeServices.length) {
        return {
            'Has Subscription': 'No',
            'Active End Date': '',
            'Last Package': '',
        };
    }

    const active = activeServices
        .map((service) => ({
            name: service?.product?.name || '',
            end: Number(service?.service_terms?.end_date) || 0,
        }))
        .sort((a, b) => a.end - b.end || a.name.localeCompare(b.name));

    return {
        'Has Subscription': 'Yes',
        'Active End Date': active.map((service) => formatDate(service.end)).filter(Boolean).join(' | '),
        'Last Package': active.map((service) => service.name).filter(Boolean).join(' | '),
    };
};

const loadSubscriptions = async (contactIds) => {
    const byContact = new Map();
    if (!contactIds.length) return byContact;

    const collection = mongoose.connection.db.collection('Subscriptions');
    const docs = await collection.find(
        { contact_id: { $in: contactIds } },
        {
            projection: {
                _id: 0,
                contact_id: 1,
                'services.product.name': 1,
                'services.state': 1,
                'services.service_terms.end_date': 1,
            },
        }
    ).toArray();
    docs.forEach((doc) => {
        const list = byContact.get(doc.contact_id) || [];
        list.push(doc);
        byContact.set(doc.contact_id, list);
    });
    return byContact;
};

const SUBSCRIPTION_PROJECTION = {
    _id: 0,
    contact_id: 1,
    'services.product.name': 1,
    'services.state': 1,
    'services.service_terms.end_date': 1,
};

const groupSubscriptions = (docs) => {
    const byContact = new Map();
    docs.forEach((doc) => {
        const list = byContact.get(doc.contact_id) || [];
        list.push(doc);
        byContact.set(doc.contact_id, list);
    });
    return byContact;
};

const loadEffectiveForContacts = async (contactIds) => {
    if (!contactIds.length) return new Map();
    const collection = mongoose.connection.db.collection('Subscriptions');
    const docs = await collection.find(
        { contact_id: { $in: contactIds }, 'services.state': 'EFFECTIVE' },
        { projection: SUBSCRIPTION_PROJECTION }
    ).toArray();
    return groupSubscriptions(docs);
};

const loadAllEffectiveSubscriptions = async () => {
    const collection = mongoose.connection.db.collection('Subscriptions');
    const filter = { 'services.state': 'EFFECTIVE' };
    const options = { projection: SUBSCRIPTION_PROJECTION, hint: 'svc_state' };
    let docs;
    try {
        docs = await collection.find(filter, options).batchSize(2000).toArray();
    } catch (error) {
        docs = await collection.find(filter, { projection: SUBSCRIPTION_PROJECTION }).batchSize(2000).toArray();
    }
    return groupSubscriptions(docs);
};

const csvCell = (value) => {
    const text = value == null ? '' : String(value);
    if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
};

const toCsv = (rows) => {
    const lines = [CSV_FIELDS.join(',')];
    rows.forEach((row) => {
        lines.push(CSV_FIELDS.map((field) => csvCell(row[field])).join(','));
    });
    return lines.join('\n');
};

const attachSubscription = (rows, subscriptionsByContact) => rows.map((row) => {
    const summary = activationSummary(subscriptionsByContact.get(row.contact_id));
    const { contact_id, ...rest } = row;
    return { ...rest, ...summary };
});

const toNumber = (value) => {
    if (value === null || value === undefined || value === '') return 0;
    if (typeof value === 'object' && value.toString) {
        const n = Number(value.toString());
        return Number.isFinite(n) ? n : 0;
    }
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
};

const contactName = (doc) => {
    const person = `${doc?.demographics?.first_name || ''} ${doc?.demographics?.last_name || ''}`.trim();
    return person || doc?.profile?.name || '';
};

const contactPhone = (phone) => {
    if (Array.isArray(phone)) return phone.map(contactPhone).filter(Boolean).join(', ');
    if (phone && typeof phone === 'object') return phone.number || phone.value || '';
    return phone == null ? '' : String(phone);
};

const shapeContact = (doc) => ({
    contact_id: doc.contact_id,
    'Account Number': doc.account?.number || '',
    Name: contactName(doc),
    'Customer Code': doc.profile?.code == null ? '' : String(doc.profile.code),
    Phone: contactPhone(doc.phone),
    'Account Status': doc.account?.life_cycle_state || '',
    Tags: (doc.tags || []).map((tag) => tag?.name).filter(Boolean).join(', '),
    'Account Balance': toNumber(doc.account?.balance),
    'Sales Model': doc.sales_model?.name || '',
    Atoll: doc.location?.province || '',
    Island: doc.location?.city || '',
});

const CONTACT_PROJECTION = {
    _id: 0,
    contact_id: 1,
    'account.number': 1,
    'account.life_cycle_state': 1,
    'account.balance': 1,
    'demographics.first_name': 1,
    'demographics.last_name': 1,
    'profile.name': 1,
    'profile.code': 1,
    phone: 1,
    'tags.name': 1,
    'sales_model.name': 1,
    'location.province': 1,
    'location.city': 1,
};

const contactMatches = (doc, match) => {
    const status = match['account.life_cycle_state'];
    if (status?.$in) {
        if (!status.$in.includes(doc.account?.life_cycle_state)) return false;
    } else if (status && doc.account?.life_cycle_state !== status) {
        return false;
    }
    if (match.$or) {
        const regex = match.$or[0]?.['account.number'];
        if (!regex) return true;
        const haystack = [
            doc.account?.number,
            doc.profile?.name,
            doc.profile?.code,
            Array.isArray(doc.phone) ? doc.phone.join(' ') : doc.phone,
            `${doc.demographics?.first_name || ''} ${doc.demographics?.last_name || ''}`,
        ].map((value) => String(value || ''));
        return haystack.some((value) => regex.test(value));
    }
    return true;
};

const loadContacts = async (collection, match, useStatusIndex) => {
    if (isSnapshotReady()) {
        return [...getAllContacts().values()]
            .filter((doc) => contactMatches(doc, match))
            .map(shapeContact)
            .sort((a, b) => String(a['Account Number']).localeCompare(String(b['Account Number']), undefined, { numeric: true }));
    }

    const options = { projection: CONTACT_PROJECTION };
    if (useStatusIndex) options.hint = 'idx_account_status_number';
    let docs;
    try {
        docs = await collection.find(match, options).batchSize(5000).toArray();
    } catch (error) {
        if (!useStatusIndex) throw error;
        docs = await collection.find(match, { projection: CONTACT_PROJECTION }).batchSize(5000).toArray();
    }
    return docs
        .map(shapeContact)
        .sort((a, b) => String(a['Account Number']).localeCompare(String(b['Account Number']), undefined, { numeric: true }));
};

const exportActiveAccountsReport = async (filters = {}) => {
    assertMongoConnected();
    const page = Math.max(1, parseInt(filters.page, 10) || 1);
    const limit = Math.max(1, Math.min(parseInt(filters.limit, 10) || 20, 200));
    const format = filters.format || 'json';
    const status = resolveStatus(filters.status);
    const match = buildMatch(filters.search, status);
    const collection = mongoose.connection.db.collection('ContactProfiles');

    if (format === 'csv') {
        const enriched = await buildCsvRows(collection, match);

        return {
            isCsv: true,
            csv: toCsv(enriched),
            summary: { total: enriched.length, accountStatus: status },
        };
    }

    const [countRow] = await collection.aggregate([
        { $match: match },
        { $count: 'total' },
    ], AGG_OPTS).toArray();
    const totalItems = countRow?.total || 0;
    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / limit);
    const data = await collection.aggregate([
        { $match: match },
        { $sort: { 'account.number': 1, contact_id: 1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        projectStage,
    ], AGG_OPTS).toArray();
    const subscriptionsByContact = await loadSubscriptions(data.map((row) => row.contact_id).filter(Boolean));

    return {
        data: attachSubscription(data, subscriptionsByContact),
        summary: { total: totalItems, accountStatus: status },
        pagination: { page, limit, totalItems, totalPages },
    };
};

const writeCsvRows = (res, rows) => {
    if (!rows.length) return;
    res.write(`${rows.map((row) => CSV_FIELDS.map((field) => csvCell(row[field])).join(',')).join('\n')}\n`);
};

const buildCsvRows = async (collection, match) => {
    const searching = Boolean(match.$or);
    if (searching) {
        const rows = await loadContacts(collection, match, false);
        const subscriptionsByContact = await loadEffectiveForContacts(
            rows.map((row) => row.contact_id).filter(Boolean)
        );
        return attachSubscription(rows, subscriptionsByContact);
    }

    const [rows, subscriptionsByContact] = await Promise.all([
        loadContacts(collection, match, true),
        loadAllEffectiveSubscriptions(),
    ]);
    return attachSubscription(rows, subscriptionsByContact);
};

const writeActiveAccountsCsv = async (res, filters = {}) => {
    assertMongoConnected();
    await ensureSnapshotReady();
    const status = resolveStatus(filters.status);
    const collection = mongoose.connection.db.collection('ContactProfiles');
    res.write(`${CSV_FIELDS.join(',')}\n`);
    const rows = await buildCsvRows(collection, buildMatch(filters.search, status));
    const chunkSize = 5000;
    for (let i = 0; i < rows.length; i += chunkSize) {
        writeCsvRows(res, rows.slice(i, i + chunkSize));
    }
    res.end();
};

module.exports = {
    exportActiveAccountsReport,
    writeActiveAccountsCsv,
};
