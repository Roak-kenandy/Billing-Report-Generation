const mongoose = require('mongoose');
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
    'Future Remaining Days Till Expiration',
    'Future Subscription Period From Date',
    'Future Subscription Period To Date',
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

const numericValue = (fieldPath) => ({
  $convert: {
    input: {
      $cond: [
        { $isArray: fieldPath },
        { $arrayElemAt: [fieldPath, 0] },
        fieldPath,
      ],
    },
    to: 'double',
    onError: 0,
    onNull: 0,
  },
});

const packageDurationDaysExpr = {
  $let: {
    vars: {
      count: numericValue('$duration'),
      unit: { $toUpper: { $ifNull: ['$uot', ''] } },
    },
    in: {
      $switch: {
        branches: [
          { case: { $and: [{ $gt: ['$$count', 0] }, { $eq: ['$$unit', 'DAY'] }] }, then: '$$count' },
          { case: { $and: [{ $gt: ['$$count', 0] }, { $eq: ['$$unit', 'WEEK'] }] }, then: { $multiply: ['$$count', 7] } },
          { case: { $and: [{ $gt: ['$$count', 0] }, { $eq: ['$$unit', 'MONTH'] }] }, then: { $multiply: ['$$count', 30] } },
          { case: { $and: [{ $gt: ['$$count', 0] }, { $eq: ['$$unit', 'YEAR'] }] }, then: { $multiply: ['$$count', 365] } },
        ],
        default: 0,
      },
    },
  },
};

const currentRemainingDaysExpr = (todayIndex) => ({
  $subtract: [
    { $floor: { $divide: [{ $add: ['$to', 5 * 3600] }, 86400] } },
    todayIndex,
  ],
});

const eligibleFuturePackageDaysExpr = {
  $let: {
    vars: {
      packageDays: packageDurationDaysExpr,
      packagePrice: numericValue('$price'),
      accountBalance: numericValue('$contact.account.balance'),
      creditLimit: numericValue('$contact.account.credit_limit'),
      alreadyRenewed: {
        $or: [
          { $eq: ['$hasQueuedRenewal', true] },
          {
            $and: [
              { $gt: ['$termEnd', 0] },
              { $gt: ['$ratedUpTo', { $add: ['$termEnd', 86400] }] },
            ],
          },
        ],
      },
    },
    in: {
      $cond: [
        {
          $and: [
            { $not: ['$$alreadyRenewed'] },
            { $gt: ['$$packageDays', 0] },
            { $gt: ['$$packagePrice', 0] },
            { $gte: [{ $subtract: ['$$creditLimit', '$$accountBalance'] }, '$$packagePrice'] },
          ],
        },
        '$$packageDays',
        0,
      ],
    },
  },
};

const forecastStages = (todayIndex) => ([
  CONTACT_LOOKUP,
  UNWIND_CONTACT,
  {
    $addFields: {
      currentRemainingDays: currentRemainingDaysExpr(todayIndex),
      futurePackageDays: eligibleFuturePackageDaysExpr,
    },
  },
  {
    $addFields: {
      futureRemainingDays: {
        $cond: [
          { $gt: ['$futurePackageDays', 0] },
          { $add: ['$currentRemainingDays', '$futurePackageDays'] },
          null,
        ],
      },
      futureFrom: {
        $cond: [
          { $gt: ['$futurePackageDays', 0] },
          {
            $subtract: [
              {
                $multiply: [
                  {
                    $add: [
                      { $floor: { $divide: [{ $add: ['$to', 5 * 3600] }, 86400] } },
                      1,
                    ],
                  },
                  86400,
                ],
              },
              5 * 3600,
            ],
          },
          null,
        ],
      },
    },
  },
  {
    $addFields: {
      futureTo: {
        $cond: [
          { $gt: ['$futurePackageDays', 0] },
          {
            $add: [
              '$futureFrom',
              { $multiply: [{ $subtract: ['$futurePackageDays', 1] }, 86400] },
            ],
          },
          null,
        ],
      },
    },
  },
]);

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

const buildPipeline = (reportType, todayStart, { range = null } = {}) => {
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
              termEnd: asSeconds('$$s.service_terms.end_date'),
              ratedUpTo: asSeconds('$$s.rated_up_to_date'),
              duration: { $ifNull: ['$$s.service_terms.duration', '$$s.price_terms.billing_period_duration'] },
              uot: { $ifNull: ['$$s.service_terms.uot', '$$s.price_terms.billing_period_uot'] },
              price: '$$s.price_terms.price',
              autoRenew: '$$s.termed_auto_renewed',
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
      { $addFields: { chosen: chosenFromPool({ $eq: ['$$s.end', '$anchor'] }) } },
      {
        $addFields: {
          hasQueuedRenewal: {
            $gt: [
              {
                $size: {
                  $filter: {
                    input: '$services',
                    as: 's',
                    cond: {
                      $and: [
                        { $not: { $in: ['$$s.state', ['CANCELLED', 'SWAPPED', 'DRAFT']] } },
                        { $gte: ['$$s.start', '$chosen.end'] },
                        { $gt: ['$$s.end', '$chosen.end'] },
                      ],
                    },
                  },
                },
              },
              0,
            ],
          },
        },
      }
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
      ...(reportType === 'future' ? {
        duration: '$chosen.duration',
        uot: '$chosen.uot',
        price: '$chosen.price',
        autoRenew: '$chosen.autoRenew',
        termEnd: '$chosen.termEnd',
        ratedUpTo: '$chosen.ratedUpTo',
        hasQueuedRenewal: 1,
      } : {}),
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
      'Remaining Days Till Expiration': row.currentRemainingDays ?? remainingDays(row.to),
      'Future Remaining Days Till Expiration': row.futurePackageDays > 0 ? row.futureRemainingDays : '',
      'Future Subscription Period From Date': formatDay(row.futureFrom),
      'Future Subscription Period To Date': formatDay(row.futureTo),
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
  futureRemainingDays,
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
  const range = null;
  const parseDayFilter = (value, label) => {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    if (!/^\d+$/.test(raw)) {
      const err = new Error(`${label} must be a whole number of 0 or more.`);
      err.statusCode = 400;
      throw err;
    }
    return Number(raw);
  };
  const currentDaysFilter = reportType === 'future' ? parseDayFilter(remainingDays, 'Remaining days') : null;
  const futureDaysFilter = reportType === 'future' ? parseDayFilter(futureRemainingDays, 'Future remaining days') : null;
  const todayIndex = Math.floor((Math.floor(Date.now() / 1000) + 5 * 3600) / 86400);
  const pipeline = buildPipeline(reportType, maldivesTodayStart(), { range });
  const needsForecastBeforePage = reportType === 'future' && (hasContactFilter || currentDaysFilter !== null || futureDaysFilter !== null);

  if (hasContactFilter && reportType !== 'future') {
    pipeline.push(CONTACT_LOOKUP, UNWIND_CONTACT, { $match: contactMatch });
  }
  if (needsForecastBeforePage) {
    pipeline.push(...forecastStages(todayIndex));
    if (hasContactFilter) pipeline.push({ $match: contactMatch });
    if (currentDaysFilter !== null) pipeline.push({ $match: { currentRemainingDays: currentDaysFilter } });
    if (futureDaysFilter !== null) pipeline.push({ $match: { futureRemainingDays: futureDaysFilter } });
  }

  if (format === 'json') {
    const pageStages = [{ $skip: skip }, { $limit: limitNum }];
    if (reportType === 'future' && !needsForecastBeforePage) {
      pageStages.push(...forecastStages(todayIndex));
    } else if (!hasContactFilter && reportType !== 'future') {
      pageStages.push(CONTACT_LOOKUP, UNWIND_CONTACT);
    }
    pipeline.push({
      $facet: {
        meta: [{ $count: 'total' }],
        data: pageStages,
      },
    });
  } else if (reportType === 'future' && !needsForecastBeforePage) {
    pipeline.push(...forecastStages(todayIndex));
  } else if (!hasContactFilter) {
    pipeline.push(CONTACT_LOOKUP, UNWIND_CONTACT);
  }

  if (format !== 'json') {
    return { pipeline, fields, reportType };
  }

  const raw = await mongoose.connection.db
    .collection('Subscriptions')
    .aggregate(pipeline, AGG_OPTS)
    .toArray();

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
};

const csvCell = (value) => {
  const text = value == null ? '' : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
};

const csvLine = (row, fields) => fields.map((field) => csvCell(row[field])).join(',');

const streamReport = async (res, params) => {
  const { pipeline, fields, reportType } = await exportReport({ ...params, format: 'csv' });
  const writeLine = (line) => new Promise((resolve, reject) => {
    const ok = res.write(line);
    if (ok) {
      resolve();
      return;
    }
    const onDrain = () => {
      res.removeListener('error', onError);
      resolve();
    };
    const onError = (error) => {
      res.removeListener('drain', onDrain);
      reject(error);
    };
    res.once('drain', onDrain);
    res.once('error', onError);
  });

  await writeLine(`${fields.map(csvCell).join(',')}\n`);
  if (typeof res.flush === 'function') res.flush();

  const cursor = mongoose.connection.db
    .collection('Subscriptions')
    .aggregate(pipeline, { ...AGG_OPTS, batchSize: 200 });

  let written = 0;
  for await (const doc of cursor) {
    if (res.writableEnded || res.destroyed) {
      await cursor.close();
      return;
    }
    await writeLine(`${csvLine(mapRow(doc, reportType), fields)}\n`);
    written += 1;
    if (written % 100 === 0 && typeof res.flush === 'function') res.flush();
  }
  res.end();
};

module.exports = {
  exportReport,
  streamReport,
  COLUMNS,
};
