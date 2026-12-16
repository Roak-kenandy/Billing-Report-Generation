const mongoose = require('mongoose');
const { parse } = require('json2csv');
const { isMongoConnected } = require('../config/db');

const CSV_FIELDS = [
    'Date',
    'Time',
    'Executed User mail',
    'From Account',
    'To Account',
    'Balance Transferred',
    'Remark/Note',
];

const INDEX_HINT = { type: 1, 'transaction.posted_date': 1 };

const assertMongo = () => {
    if (!isMongoConnected()) {
        const error = new Error('MongoDB is not connected. This report requires CRM MongoDB.');
        error.statusCode = 503;
        throw error;
    }
};

const maldivesDayStart = (value) => {
    const day = String(value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
    return Math.floor(Date.parse(`${day}T00:00:00+05:00`) / 1000);
};

const maldivesDayEnd = (value) => {
    const start = maldivesDayStart(value);
    return start === undefined ? undefined : start + 86399;
};

const amountOf = (value) => {
    if (value === null || value === undefined || value === '') return '';
    const n = Number(value.toString());
    return Number.isFinite(n) ? n.toFixed(2) : '';
};

const maldivesParts = (unix) => {
    const n = Number(unix);
    if (!Number.isFinite(n) || n <= 0) return { date: '', time: '' };
    const iso = new Date((n + 5 * 3600) * 1000).toISOString();
    const [date, time] = iso.slice(0, 16).split('T');
    const [year, month, day] = date.split('-');
    return { date: `${day}.${month}.${year}`, time };
};

const mapRow = (event) => {
    const when = maldivesParts(event.transaction?.posted_date || event.submited_date);
    return {
        Date: when.date,
        Time: when.time,
        'Executed User mail': event.submited_by_user_name || '',
        'From Account': event.financials?.account?.number || '',
        'To Account': event.financials?.target_account?.number || '',
        'Balance Transferred': amountOf(event.transaction?.total_amount),
        'Remark/Note': event.transaction?.notes || '',
    };
};

const buildQuery = ({ startDate, endDate, search }) => {
    const start = maldivesDayStart(startDate);
    const end = maldivesDayEnd(endDate);
    if (start === undefined || end === undefined) {
        const error = new Error('Select both a start date and an end date.');
        error.statusCode = 400;
        throw error;
    }
    if (start > end) {
        const error = new Error('Start date cannot be after end date.');
        error.statusCode = 400;
        throw error;
    }
    const query = {
        type: 'TRANSFER_POSTED',
        'transaction.life_cycle_state': 'POSTED',
        'transaction.posted_date': { $gte: start, $lte: end },
    };
    const term = String(search || '').trim();
    if (term) {
        const pattern = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.$or = [
            { submited_by_user_name: { $regex: pattern, $options: 'i' } },
            { 'financials.account.number': { $regex: pattern, $options: 'i' } },
            { 'financials.target_account.number': { $regex: pattern, $options: 'i' } },
            { 'transaction.notes': { $regex: pattern, $options: 'i' } },
            { 'transaction.number': { $regex: pattern, $options: 'i' } },
        ];
    }
    return query;
};

const exportAccountTransferReport = async ({ startDate, endDate, search, page = 1, limit = 20, format = 'json' }) => {
    assertMongo();
    const query = buildQuery({ startDate, endDate, search });
    const collection = mongoose.connection.db.collection('Events');
    const cursor = () => collection.find(query).hint(INDEX_HINT).sort({ 'transaction.posted_date': -1, _id: -1 });

    if (format === 'csv') {
        const rows = await cursor().toArray();
        return { isCsv: true, csv: parse(rows.map(mapRow), { fields: CSV_FIELDS }) };
    }

    const pageNumber = Math.max(1, Number(page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(limit) || 20));
    const [total, events] = await Promise.all([
        collection.countDocuments(query),
        cursor().skip((pageNumber - 1) * pageSize).limit(pageSize).toArray(),
    ]);

    return {
        data: events.map(mapRow),
        pagination: {
            page: pageNumber,
            limit: pageSize,
            total,
            totalPages: Math.ceil(total / pageSize),
        },
    };
};

module.exports = { exportAccountTransferReport };
