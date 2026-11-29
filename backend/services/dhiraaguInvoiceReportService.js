const mongoose = require('mongoose');
const { parse } = require('json2csv');
const { isMongoConnected } = require('../config/db');

const AGG_OPTS = { maxTimeMS: 600000, allowDiskUse: true };

const CRM_NAMES = {
    'Dhiraagu TV User': { first: 'Dhiraagu', last: 'TV User' },
    'Dhiraagu OTT User': { first: 'Dhiraagu', last: 'OTT User' },
};

const CSV_FIELDS = [
    'Date of invoice',
    'Phone number',
    'Name',
    'Tag',
    'Product Name',
    'Price',
    'Invoice number',
];

const assertMongoConnected = () => {
    if (!isMongoConnected()) {
        const err = new Error('MongoDB is not connected. This report requires CRM MongoDB.');
        err.statusCode = 503;
        throw err;
    }
};

const toMaldivesDay = (value) => {
    const str = String(value || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const ms = Date.parse(str);
    if (Number.isNaN(ms)) return null;
    return new Date(ms + 5 * 3600 * 1000).toISOString().slice(0, 10);
};

const maldivesDayStart = (value) => {
    const day = toMaldivesDay(value);
    return day ? Math.floor(Date.parse(`${day}T00:00:00+05:00`) / 1000) : undefined;
};

const maldivesDayEnd = (value) => {
    const start = maldivesDayStart(value);
    return start === undefined ? undefined : start + 86399;
};

const formatDate = (ts) => {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    return new Date((n + 5 * 3600) * 1000).toISOString().slice(0, 10);
};

const toNumber = (value) => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'object' && value.toString) {
        const n = Number(value.toString());
        return Number.isFinite(n) ? n : null;
    }
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
};

const formatPrice = (value) => {
    const n = toNumber(value);
    return n === null ? '' : n.toFixed(2);
};

const getPhone = (phone) => {
    if (Array.isArray(phone)) return getPhone(phone[0]);
    if (phone && typeof phone === 'object') return phone.number || phone.value || '';
    return phone ? String(phone) : '';
};

const getTags = (tags) => {
    if (!Array.isArray(tags)) return '';
    return tags.map((tag) => tag?.name).filter(Boolean).join(', ');
};

const fullName = (contact) => {
    const first = contact?.demographics?.first_name || '';
    const last = contact?.demographics?.last_name || '';
    return `${first} ${last}`.trim();
};

const parseDateRange = (startDate, endDate) => {
    const start = maldivesDayStart(startDate);
    const end = maldivesDayEnd(endDate);
    if (start === undefined || end === undefined) {
        const err = new Error('Start date and end date are required (YYYY-MM-DD).');
        err.statusCode = 400;
        throw err;
    }
    if (start > end) {
        const err = new Error('Start date must be on or before end date.');
        err.statusCode = 400;
        throw err;
    }
    return { start, end };
};

const resolveCrmNames = (crmName) => {
    const requested = String(crmName || '').trim();
    if (!requested || requested.toLowerCase() === 'all') return Object.keys(CRM_NAMES);
    if (!CRM_NAMES[requested]) {
        const err = new Error('CRM name must be Dhiraagu TV User or Dhiraagu OTT User.');
        err.statusCode = 400;
        throw err;
    }
    return [requested];
};

const contactNameQuery = (names) => {
    const clauses = names.map((name) => ({
        'demographics.first_name': CRM_NAMES[name].first,
        'demographics.last_name': CRM_NAMES[name].last,
    }));
    return clauses.length === 1 ? clauses[0] : { $or: clauses };
};

const exportDhiraaguInvoiceReport = async (filters = {}) => {
    assertMongoConnected();
    const { start, end } = parseDateRange(filters.startDate, filters.endDate);
    const names = resolveCrmNames(filters.crmName);
    const page = Math.max(1, parseInt(filters.page, 10) || 1);
    const limit = Math.max(1, Math.min(parseInt(filters.limit, 10) || 20, 200));
    const format = filters.format || 'json';
    const search = String(filters.search || '').trim().toLowerCase();

    const db = mongoose.connection.db;
    const contacts = await db.collection('ContactProfiles').find(contactNameQuery(names), {
        projection: {
            _id: 0,
            contact_id: 1,
            phone: 1,
            'tags.name': 1,
            'demographics.first_name': 1,
            'demographics.last_name': 1,
        },
    }).toArray();

    const contactsById = new Map(contacts.map((contact) => [contact.contact_id, contact]));
    const contactIds = contacts.map((contact) => contact.contact_id).filter(Boolean);

    const emptySummary = {
        total: 0,
        crmName: names.length === 1 ? names[0] : 'All',
        startDate: formatDate(start),
        endDate: formatDate(end),
    };

    if (!contactIds.length) {
        if (format === 'csv') return { isCsv: true, csv: parse([], { fields: CSV_FIELDS }), summary: emptySummary };
        return {
            data: [],
            summary: emptySummary,
            pagination: { page, limit, totalItems: 0, totalPages: 0 },
        };
    }

    const lines = await db.collection('Events').aggregate([
        {
            $match: {
                type: 'INVOICE_POSTED',
                contact_id: { $in: contactIds },
                $expr: {
                    $let: {
                        vars: {
                            invoiceDate: { $ifNull: ['$transaction.issued_date', '$transaction.posted_date'] },
                        },
                        in: {
                            $and: [
                                { $gte: ['$$invoiceDate', start] },
                                { $lte: ['$$invoiceDate', end] },
                            ],
                        },
                    },
                },
            },
        },
        { $unwind: { path: '$products', preserveNullAndEmptyArrays: true } },
        {
            $project: {
                _id: 0,
                contact_id: 1,
                invoiceDate: { $ifNull: ['$transaction.issued_date', '$transaction.posted_date'] },
                invoiceNumber: { $ifNull: ['$transaction.number', ''] },
                productName: { $ifNull: ['$products.product.name', ''] },
                price: { $ifNull: ['$products.total_amount', '$transaction.total_amount'] },
            },
        },
        { $sort: { invoiceDate: -1, invoiceNumber: 1, productName: 1 } },
    ], AGG_OPTS).toArray();

    let rows = lines.map((line) => {
        const contact = contactsById.get(line.contact_id) || {};
        return {
            'Date of invoice': formatDate(line.invoiceDate),
            'Phone number': getPhone(contact.phone),
            Name: fullName(contact),
            Tag: getTags(contact.tags),
            'Product Name': line.productName || '',
            Price: formatPrice(line.price),
            'Invoice number': line.invoiceNumber || '',
        };
    });

    if (search) {
        rows = rows.filter((row) => CSV_FIELDS.some((field) => String(row[field] || '').toLowerCase().includes(search)));
    }

    const summary = { ...emptySummary, total: rows.length };

    if (format === 'csv') {
        return { isCsv: true, csv: parse(rows, { fields: CSV_FIELDS }), summary };
    }

    const totalItems = rows.length;
    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / limit);
    const startIdx = (page - 1) * limit;

    return {
        data: rows.slice(startIdx, startIdx + limit),
        summary,
        pagination: { page, limit, totalItems, totalPages },
    };
};

module.exports = {
    exportDhiraaguInvoiceReport,
    CRM_NAMES: Object.keys(CRM_NAMES),
};
