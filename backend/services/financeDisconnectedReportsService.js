const mongoose = require('mongoose');
const { parse } = require('json2csv');
const { isMongoConnected } = require('../config/db');

const AGG_OPTS = { maxTimeMS: 600000, allowDiskUse: true };
const LIVE_STATES = ['EFFECTIVE', 'PAUSED'];

const COLUMNS = {
  disconnected: [
    'Status',
    'Address',
    'City',
    'Island',
    'First Name',
    'Middle Name',
    'Last Name',
    'Company Name',
    'Contact Code',
    'Email Address',
    'Phone',
    'Account Balance',
    'Wallet Balance',
    'Account',
    'Service Provider',
    'Tag 1',
    'Contact Category',
    'Subscription Period From Date',
  ],
  future: [
    'Address',
    'City',
    'Island',
    'First Name',
    'Middle Name',
    'Last Name',
    'Company Name',
    'Contact Code',
    'Email Address',
    'Phone',
    'Account Balance',
    'Wallet Balance',
    'Account',
    'Service Provider',
    'Tag 1',
    'Contact Category',
    'Subscription Period From Date',
    'Subscription Period To Date',
    'Remaining Days Till Expiration',
  ],
  active: [
    'Status',
    'Address',
    'City',
    'Island',
    'First Name',
    'Middle Name',
    'Last Name',
    'Company Name',
    'Contact Code',
    'Email Address',
    'Phone',
    'Account Balance',
    'Wallet Balance',
    'Account',
    'Service Provider',
    'Tag 1',
    'Contact Category',
    'Subscription Period From Date',
  ],
};

const CONTACT_LOOKUP = {
  $lookup: {
    from: 'ContactProfiles',
    localField: '_id',
    foreignField: 'contact_id',
    pipeline: [
      { $limit: 1 },
      {
        $project: {
          _id: 0,
          demographics: 1,
          location: 1,
          profile: 1,
          account: 1,
          wallet: 1,
          phone: 1,
          email: 1,
          business_name: 1,
          organisation_name: 1,
          custom_fields: 1,
          tags: 1,
        },
      },
    ],
    as: 'contact',
  },
};

const UNWIND_CONTACT = {
  $unwind: { path: '$contact', preserveNullAndEmptyArrays: true },
};

const assertMongoConnected = () => {
  if (!isMongoConnected()) {
    const err = new Error('MongoDB is not connected. These reports require CRM MongoDB.');
    err.statusCode = 503;
    throw err;
  }
};

const maldivesTodayStart = () => {
  const now = Math.floor(Date.now() / 1000);
  const shifted = now + 5 * 3600;
  return shifted - (shifted % 86400) - 5 * 3600;
};

const expirationWindow = (remainingDays) => {
  const raw = String(remainingDays ?? '').trim();
  if (!/^\d+$/.test(raw)) {
    const err = new Error('Remaining days must be a whole number of 0 or more.');
    err.statusCode = 400;
    throw err;
  }
  const days = Number(raw);
  const today = Math.floor((Math.floor(Date.now() / 1000) + 5 * 3600) / 86400);
  const start = (today + days) * 86400 - 5 * 3600;
  return { start, end: start + 86399 };
};

const maldivesRange = (startDate, endDate) => {
  if (!startDate || !endDate) {
    const err = new Error('Start date and end date are required.');
    err.statusCode = 400;
    throw err;
  }
  const start = Math.floor(Date.parse(`${startDate}T00:00:00+05:00`) / 1000);
  const end = Math.floor(Date.parse(`${endDate}T23:59:59+05:00`) / 1000);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    const err = new Error('Start date and end date are required.');
    err.statusCode = 400;
    throw err;
  }
  if (start > end) {
    const err = new Error('Start date must be on or before the end date.');
    err.statusCode = 400;
    throw err;
  }
  return { start, end };
};

const normalizeSeconds = (value) => {
  const ts = Number(value);
  if (!Number.isFinite(ts) || ts <= 0) return 0;
  return ts > 100000000000 ? Math.floor(ts / 1000) : ts;
};

const formatDay = (seconds) => {
  const ts = normalizeSeconds(seconds);
  if (!ts) return '';
  const iso = new Date((ts + 5 * 3600) * 1000).toISOString().slice(0, 10);
  const year = Number(iso.slice(0, 4));
  if (year < 1990 || year > 2100) return '';
  return iso;
};

const remainingDays = (endSeconds) => {
  const ts = normalizeSeconds(endSeconds);
  if (!ts) return '';
  const endDay = Math.floor((ts + 5 * 3600) / 86400);
  const today = Math.floor((Math.floor(Date.now() / 1000) + 5 * 3600) / 86400);
  return endDay - today;
};

const asSeconds = (fieldExpr) => ({
  $let: {
    vars: {
      raw: { $convert: { input: fieldExpr, to: 'double', onError: 0, onNull: 0 } },
    },
    in: {
      $cond: [
        { $lte: ['$$raw', 0] },
        null,
        {
          $cond: [
            { $gt: ['$$raw', 100000000000] },
            { $floor: { $divide: ['$$raw', 1000] } },
            '$$raw',
          ],
        },
      ],
    },
  },
});

const toNumber = (value) => {
  if (value == null || value === '') return 0;
  if (Array.isArray(value)) return toNumber(value[0]);
  if (typeof value === 'object' && typeof value.toString === 'function') {
    const parsed = Number(value.toString());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatAmount = (value) => toNumber(value).toFixed(2);

const getCustomField = (fields, key) => {
  if (!Array.isArray(fields)) return '';
  const field = fields.find((item) => item?.key === key);
  return field?.value_label ?? field?.value ?? '';
};

const formatPhone = (phone) => {
  if (Array.isArray(phone)) return phone.filter(Boolean).join(', ');
  return phone == null ? '' : String(phone);
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const joinAddress = (location) =>
  [location?.address_line1, location?.address_line2].filter(Boolean).join(', ');

const chosenFromPool = (matchExpr) => ({
  $arrayElemAt: [
    {
      $filter: {
        input: '$pool',
        as: 's',
        cond: matchExpr,
      },
    },
    0,
  ],
});

const buildPipeline = (reportType, todayStart, { range = null, expiration = null } = {}) => {
  const pipeline = [];

  if (reportType === 'active') {
    pipeline.push({ $match: { 'services.state': { $in: LIVE_STATES } } });
  } else if (reportType === 'future') {
    pipeline.push({
      $match: {
        services: {
          $elemMatch: {
            state: 'EFFECTIVE',
            $or: [
              { 'service_terms.end_date': { $gte: todayStart } },
              { rated_up_to_date: { $gte: todayStart } },
            ],
          },
        },
      },
    });
  }

  pipeline.push(
    {
      $project: {
        contact_id: 1,
        subState: '$state',
        services: {
          $map: {
            input: {
              $filter: {
                input: { $ifNull: ['$services', []] },
                as: 's',
                cond: {
                  $and: [
                    { $ne: ['$$s.state', null] },
                    { $ne: ['$$s.state', 'DRAFT'] },
                  ],
                },
              },
            },
            as: 's',
            in: {
              state: '$$s.state',
              start: asSeconds('$$s.service_terms.start_date'),
              end: asSeconds({ $ifNull: ['$$s.service_terms.end_date', '$$s.rated_up_to_date'] }),
            },
          },
        },
      },
    },
    {
      $group: {
        _id: '$contact_id',
        subStates: { $addToSet: '$subState' },
        serviceLists: { $push: '$services' },
      },
    },
    {
      $addFields: {
        services: {
          $reduce: {
            input: '$serviceLists',
            initialValue: [],
            in: { $concatArrays: ['$$value', '$$this'] },
          },
        },
      },
    },
    { $project: { serviceLists: 0 } }
  );

  if (reportType === 'disconnected') {
    pipeline.push(
      {
        $addFields: {
          hasLive: {
            $anyElementTrue: {
              $map: {
                input: '$services',
                as: 's',
                in: { $in: ['$$s.state', LIVE_STATES] },
              },
            },
          },
        },
      },
      { $match: { hasLive: false, services: { $ne: [] } } },
      {
        $match: {
          $expr: {
            $and: [
              { $in: ['INACTIVE', '$subStates'] },
              { $not: { $in: ['CHURNED', '$subStates'] } },
            ],
          },
        },
      },
      {
        $addFields: {
          notEffective: {
            $filter: {
              input: '$services',
              as: 's',
              cond: { $eq: ['$$s.state', 'NOT_EFFECTIVE'] },
            },
          },
        },
      },
      {
        $addFields: {
          pool: {
            $cond: [{ $gt: [{ $size: '$notEffective' }, 0] }, '$notEffective', '$services'],
          },
        },
      },
      {
        $addFields: {
          anchor: {
            $max: {
              $map: {
                input: '$pool',
                as: 's',
                in: { $ifNull: ['$$s.end', '$$s.start'] },
              },
            },
          },
        },
      },
      {
        $addFields: {
          chosen: chosenFromPool({
            $eq: [{ $ifNull: ['$$s.end', '$$s.start'] }, '$anchor'],
          }),
        },
      }
    );
  } else if (reportType === 'future') {
    pipeline.push(
      {
        $addFields: {
          pool: {
            $filter: {
              input: '$services',
              as: 's',
              cond: {
                $and: [
                  { $eq: ['$$s.state', 'EFFECTIVE'] },
                  { $gte: ['$$s.end', todayStart] },
                ],
              },
            },
          },
        },
      },
      { $match: { 'pool.0': { $exists: true } } },
      { $addFields: { anchor: { $min: '$pool.end' } } },
      { $addFields: { chosen: chosenFromPool({ $eq: ['$$s.end', '$anchor'] }) } }
    );
  } else {
    pipeline.push(
      {
        $addFields: {
          pool: {
            $filter: {
              input: '$services',
              as: 's',
              cond: { $in: ['$$s.state', LIVE_STATES] },
            },
          },
        },
      },
      { $match: { 'pool.0': { $exists: true } } },
      { $addFields: { anchor: { $max: '$pool.start' } } },
      { $addFields: { chosen: chosenFromPool({ $eq: ['$$s.start', '$anchor'] }) } }
    );
  }

  const statusExpr = reportType === 'disconnected'
    ? { $literal: 'INACTIVE' }
    : reportType === 'active'
      ? {
        $cond: [
          { $in: ['ACTIVE', '$subStates'] },
          'ACTIVE',
          { $ifNull: ['$chosen.state', 'EFFECTIVE'] },
        ],
      }
      : null;

  pipeline.push({
    $project: {
      status: statusExpr || { $literal: '' },
      from: '$chosen.start',
      to: '$chosen.end',
    },
  });

  if (reportType === 'active' && range) {
    pipeline.push({
      $match: {
        $and: [
          { $or: [{ from: null }, { from: { $lte: range.end } }] },
          { $or: [{ to: null }, { to: { $exists: false } }, { to: { $gte: range.start } }] },
        ],
      },
    });
  }

  if (reportType === 'future' && expiration) {
    pipeline.push({
      $match: { to: { $gte: expiration.start, $lte: expiration.end } },
    });
  }

  const sort = reportType === 'future'
    ? { to: 1, _id: 1 }
    : reportType === 'active'
      ? { from: -1, _id: 1 }
      : { to: -1, _id: 1 };

  pipeline.push({ $sort: sort });
  return pipeline;
};

const buildContactMatch = ({ search, atoll, island }) => {
  const match = {};
  if (atoll) match['contact.location.province'] = atoll;
  if (island) match['contact.location.city'] = island;
  if (search) {
    const term = escapeRegex(String(search).trim());
    if (term) {
      const regex = { $regex: term, $options: 'i' };
      match.$or = [
        { 'contact.account.number': regex },
        { 'contact.profile.code': regex },
        { 'contact.phone': regex },
        { 'contact.email': regex },
        { 'contact.demographics.first_name': regex },
        { 'contact.demographics.last_name': regex },
        { 'contact.business_name': regex },
      ];
    }
  }
  return match;
};

const mapRow = (row, reportType) => {
  const contact = row.contact || {};
  const location = contact.location || {};
  const demographics = contact.demographics || {};
  const base = {
    Address: joinAddress(location),
    City: location.city || '',
    Island: location.city || '',
    'First Name': demographics.first_name || '',
    'Middle Name': demographics.middle_name || '',
    'Last Name': demographics.last_name || '',
    'Company Name': contact.business_name || contact.organisation_name || '',
    'Contact Code': contact.profile?.code || '',
    'Email Address': contact.email || getCustomField(contact.custom_fields, 'email'),
    Phone: formatPhone(contact.phone),
    'Account Balance': formatAmount(contact.account?.balance),
    'Wallet Balance': formatAmount(contact.wallet?.balance),
    Account: contact.account?.number || '',
    'Service Provider': getCustomField(contact.custom_fields, 'service_provider'),
    'Tag 1': contact.tags?.[0]?.name || '',
    'Contact Category': contact.profile?.type || '',
    'Subscription Period From Date': formatDay(row.from),
  };

  if (reportType === 'future') {
    return {
      ...base,
      'Subscription Period To Date': formatDay(row.to),
      'Remaining Days Till Expiration': remainingDays(row.to),
    };
  }

  return {
    Status: row.status || '',
    ...base,
  };
};

const exportReport = async ({
  reportType,
  search = '',
  startDate,
  endDate,
  remainingDays,
  atoll = '',
  island = '',
  page = 1,
  limit = 10,
  format = 'json',
}) => {
  assertMongoConnected();
  if (!COLUMNS[reportType]) {
    const err = new Error('Unknown report type');
    err.statusCode = 400;
    throw err;
  }

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
  const skip = (pageNum - 1) * limitNum;
  const fields = COLUMNS[reportType];
  const contactMatch = buildContactMatch({ search, atoll, island });
  const hasContactFilter = Object.keys(contactMatch).length > 0;
  const range = reportType === 'active' ? maldivesRange(startDate, endDate) : null;
  const hasRemainingDays = reportType === 'future' && String(remainingDays ?? '').trim() !== '';
  const expiration = hasRemainingDays ? expirationWindow(remainingDays) : null;
  const pipeline = buildPipeline(reportType, maldivesTodayStart(), { range, expiration });

  if (hasContactFilter) {
    pipeline.push(CONTACT_LOOKUP, UNWIND_CONTACT, { $match: contactMatch });
  }

  if (format === 'json') {
    pipeline.push({
      $facet: {
        meta: [{ $count: 'total' }],
        data: hasContactFilter
          ? [{ $skip: skip }, { $limit: limitNum }]
          : [{ $skip: skip }, { $limit: limitNum }, CONTACT_LOOKUP, UNWIND_CONTACT],
      },
    });
  } else if (!hasContactFilter) {
    pipeline.push(CONTACT_LOOKUP, UNWIND_CONTACT);
  }

  const raw = await mongoose.connection.db
    .collection('Subscriptions')
    .aggregate(pipeline, AGG_OPTS)
    .toArray();

  if (format === 'json') {
    const facet = raw[0] || { meta: [], data: [] };
    const total = facet.meta?.[0]?.total || 0;
    return {
      data: (facet.data || []).map((row) => mapRow(row, reportType)),
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalItems: total,
        totalPages: total ? Math.ceil(total / limitNum) : 0,
      },
    };
  }

  const rows = raw.map((row) => mapRow(row, reportType));
  const csv = rows.length ? parse(rows, { fields }) : `${fields.join(',')}\n`;
  return { csv, isCsv: true };
};

module.exports = {
  exportReport,
  COLUMNS,
};
