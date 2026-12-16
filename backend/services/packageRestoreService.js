const xlsx = require('xlsx');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { parse } = require('json2csv');

const CRM_BASE_URL = process.env.CRM_BASE_URL;
const CRM_API_KEY = process.env.CRM_API_KEY;
const BULK_ACTOR = /^Bulk Cancellation 2026-11/;

const STATUS = {
    READY: 'ready',
    ALREADY_HANDLED: 'already_handled',
    ALREADY_RESTORED: 'already_restored',
    NOT_FOUND: 'not_found',
    NO_PACKAGE: 'no_original_package',
    NOT_ACTIVE: 'account_not_active',
    SAME_PACKAGE: 'same_as_10_day',
};

const previews = new Map();
const jobs = new Map();
const PREVIEW_TTL_MS = 6 * 60 * 60 * 1000;

const HEADER_ALIASES = {
    contactCode: ['contact code', 'contact_code', 'contactcode', 'customer code'],
    accountNumber: ['account number', 'account_number', 'account no'],
    name: ['contact', 'name', 'customer name'],
    comments: ['comments', 'comment'],
    billingPeriod: ['billing period', 'billing_period'],
    lastPackage: ['last package', 'last_package'],
    product: ['product', 'product name'],
    subscriptionCode: ['subscription code', 'subscription_code'],
};

const normalizeHeader = (header) => String(header).trim().toLowerCase().replace(/\s+/g, ' ');

const cleanValue = (value) => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
    return String(value).replace(/^'+/, '').trim();
};

const toNumber = (value) => {
    if (value === null || value === undefined || value === '') return 0;
    const n = Number(value.toString());
    return Number.isFinite(n) ? n : 0;
};

const maldivesDate = (unix) => {
    if (!unix) return '';
    return new Date((Number(unix) + 5 * 3600) * 1000).toISOString().slice(0, 10);
};

const isExtensionRow = (row) => /10\s*day/i.test(row.billingPeriod) || /free 10 days/i.test(row.comments);

const packageNames = (value) => String(value || '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name && !/fifa/i.test(name));

const uniquePackages = (items) => {
    const seen = new Set();
    const result = [];
    for (const item of items) {
        const name = item.name;
        if (!name || seen.has(name) || /fifa/i.test(name)) continue;
        seen.add(name);
        result.push({ id: item.id || null, name });
    }
    return result;
};

const parseCustomers = (buffer, originalName = '') => {
    const isCsv = originalName.toLowerCase().endsWith('.csv');
    const workbook = isCsv
        ? xlsx.read(buffer.toString('utf8'), { type: 'string', raw: true })
        : xlsx.read(buffer, { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rawRows = xlsx.utils.sheet_to_json(sheet, { defval: '', raw: true });
    const grouped = new Map();

    for (const raw of rawRows) {
        const fields = {};
        for (const [key, value] of Object.entries(raw)) {
            const header = normalizeHeader(key);
            for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
                if (fields[field] === undefined && aliases.includes(header)) fields[field] = cleanValue(value);
            }
        }
        const contactCode = fields.contactCode || '';
        const accountNumber = (fields.accountNumber || '').toUpperCase();
        if (!contactCode && !accountNumber) continue;
        const key = contactCode || `A:${accountNumber}`;
        const current = grouped.get(key) || {
            contact_code: contactCode,
            sheet_account_number: accountNumber,
            name: fields.name || '',
            comments: [],
            last_packages: [],
            sheet_last_package: [],
            extension_product: '',
            extension_subscription: '',
            has_extension: false,
        };
        if (fields.comments && !current.comments.includes(fields.comments)) current.comments.push(fields.comments);
        current.last_packages.push(...packageNames(fields.lastPackage));
        if (fields.lastPackage && !current.sheet_last_package.includes(fields.lastPackage)) {
            current.sheet_last_package.push(fields.lastPackage);
        }
        if (isExtensionRow(fields)) {
            current.has_extension = true;
            current.extension_product = current.extension_product || fields.product || '';
            current.extension_subscription = current.extension_subscription || fields.subscriptionCode || '';
        }
        if (!current.name && fields.name) current.name = fields.name;
        grouped.set(key, current);
    }
    return [...grouped.values()];
};

const crmRequest = async (method, path, body) => {
    const response = await fetch(`${CRM_BASE_URL}${path}`, {
        method,
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            api_key: CRM_API_KEY,
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.message || data.error || `CRM request failed (${response.status})`);
        error.status = response.status;
        throw error;
    }
    return data;
};

const crmGetAll = async (path) => {
    const rows = [];
    for (let page = 1; page < 20; page += 1) {
        const separator = path.includes('?') ? '&' : '?';
        const data = await crmRequest('GET', `${path}${separator}size=100&page=${page}`);
        const content = Array.isArray(data) ? data : (data.content || []);
        rows.push(...content);
        if (Array.isArray(data) || !data.paging?.has_more) break;
    }
    return rows;
};

const standardThirtyDayPrice = async (productId, cache) => {
    if (cache.has(productId)) return cache.get(productId);
    const blocks = await crmRequest('GET', `/products/${productId}/prices`);
    const candidates = [];
    for (const block of blocks) {
        const period = block.price_terms?.billing_period;
        if (!period || period.duration !== 30 || period.uot !== 'DAY' || block.price_terms?.auto_renewed === false) continue;
        for (const price of block.prices || []) {
            const amount = Number(price.price);
            if (!(amount > 0)) continue;
            candidates.push({
                price_terms_id: price.id,
                amount,
                standard: block.price_type == null,
                isDefault: block.is_default === true,
            });
        }
    }
    candidates.sort((a, b) => Number(b.standard) - Number(a.standard)
        || Number(b.isDefault) - Number(a.isDefault)
        || a.amount - b.amount);
    const chosen = candidates[0] || null;
    cache.set(productId, chosen);
    return chosen;
};

const eventProducts = (events) => uniquePackages(
    events.flatMap((event) => (event.products || []).map((item) => ({
        id: item.product?.id || null,
        name: item.product?.name || '',
    })))
);

const buildPreviewRows = async (customers) => {
    const db = mongoose.connection.db;
    const codes = [...new Set(customers.map((row) => row.contact_code).filter(Boolean))];
    const profiles = codes.length
        ? await db.collection('ContactProfiles').find(
            { 'profile.code': { $in: codes } },
            { projection: {
                contact_id: 1,
                'profile.code': 1,
                'account.id': 1,
                'account.number': 1,
                'account.life_cycle_state': 1,
                'account.balance': 1,
                'demographics.first_name': 1,
                'demographics.last_name': 1,
            } }
        ).toArray()
        : [];
    const byCode = new Map(profiles.map((profile) => [cleanValue(profile.profile?.code), profile]));
    const contactIds = profiles.map((profile) => profile.contact_id);
    const events = contactIds.length
        ? await db.collection('Events').find({
            contact_id: { $in: contactIds },
            submited_by_user_name: BULK_ACTOR,
            type: { $in: ['CREDIT_NOTE_POSTED', 'SUBSCRIPTION'] },
        }).project({ contact_id: 1, type: 1, products: 1, 'subscription_event.event': 1 }).toArray()
        : [];
    const subs = contactIds.length
        ? await db.collection('Subscriptions').find(
            { contact_id: { $in: contactIds } },
            { projection: { contact_id: 1, code: 1, state: 1, 'services.product.name': 1, 'services.state': 1, 'services.service_terms.end_date': 1 } }
        ).toArray()
        : [];

    const priceCache = new Map();
    const rows = [];
    for (const customer of customers) {
        const profile = byCode.get(customer.contact_code);
        const base = {
            contact_code: customer.contact_code,
            sheet_account_number: customer.sheet_account_number,
            account_number: profile?.account?.number || customer.sheet_account_number,
            name: [profile?.demographics?.first_name, profile?.demographics?.last_name].filter(Boolean).join(' ') || customer.name,
            contact_id: profile?.contact_id || null,
            account_id: profile?.account?.id || null,
            account_state: profile?.account?.life_cycle_state || '',
            balance: profile ? toNumber(profile.account?.balance) : null,
            extension_product: customer.extension_product,
            extension_subscription: customer.extension_subscription,
            extension_ends: '',
            sheet_last_package: customer.sheet_last_package.join(', '),
            restore_packages: [],
            charge: 0,
            cancel_extension_first: false,
            package_source: '',
            status: STATUS.ALREADY_HANDLED,
            message: customer.comments.join(' '),
        };

        if (!customer.has_extension) {
            rows.push(base);
            continue;
        }
        if (!profile) {
            base.status = STATUS.NOT_FOUND;
            base.message = `Contact code ${customer.contact_code || '(blank)'} was not found`;
            rows.push(base);
            continue;
        }
        if (String(profile.account?.life_cycle_state || '').toUpperCase() !== 'ACTIVE' || !profile.account?.id) {
            base.status = STATUS.NOT_ACTIVE;
            base.message = 'Account is not Active';
            rows.push(base);
            continue;
        }

        const mine = events.filter((event) => event.contact_id === profile.contact_id);
        const fromCredit = eventProducts(mine.filter((event) => event.type === 'CREDIT_NOTE_POSTED'));
        const fromCancel = eventProducts(mine.filter((event) => event.subscription_event?.event === 'CANCEL'));
        let packages = fromCredit;
        base.package_source = '30 Nov bulk-cancellation credit note';
        if (packages.length === 0) {
            packages = fromCancel;
            base.package_source = '30 Nov bulk-cancellation';
        }
        if (packages.length === 0) {
            packages = uniquePackages(customer.last_packages.map((name) => ({ name })));
            base.package_source = 'Last Package column';
        }
        if (packages.length === 0) {
            base.status = STATUS.NO_PACKAGE;
            base.message = 'No original package could be identified';
            rows.push(base);
            continue;
        }

        const priced = [];
        for (const item of packages) {
            let productId = item.id;
            if (!productId) {
                const product = await db.collection('Products').findOne({ name: item.name }, { projection: { id: 1 } });
                productId = product?.id || null;
            }
            if (!productId) {
                base.status = STATUS.NO_PACKAGE;
                base.message = `${item.name} was not found in the product catalogue`;
                priced.length = 0;
                break;
            }
            const price = await standardThirtyDayPrice(productId, priceCache);
            if (!price) {
                base.status = STATUS.NO_PACKAGE;
                base.message = `${item.name} has no standard 30-day price`;
                priced.length = 0;
                break;
            }
            priced.push({ ...item, id: productId, price_terms_id: price.price_terms_id, amount: price.amount });
        }
        if (priced.length === 0) {
            rows.push(base);
            continue;
        }

        const effective = subs
            .filter((sub) => sub.contact_id === profile.contact_id)
            .flatMap((sub) => (sub.services || [])
                .filter((service) => service.state === 'EFFECTIVE')
                .map((service) => ({
                    name: service.product?.name || '',
                    end: service.service_terms?.end_date || 0,
                    code: sub.code,
                })));
        const named = effective.filter((service) => service.name === customer.extension_product);
        const extension = named.find((service) => customer.extension_subscription && String(service.code) === customer.extension_subscription) || named[0];
        base.extension_ends = maldivesDate(extension?.end);
        const already = new Set(effective.map((service) => service.name));
        const toAdd = priced.filter((item) => item.name !== customer.extension_product && !already.has(item.name));
        base.restore_packages = toAdd;
        base.charge = Number(toAdd.reduce((sum, item) => sum + item.amount, 0).toFixed(2));
        base.cancel_extension_first = false;
        const sheetText = customer.sheet_last_package.join(', ').toLowerCase();
        const differs = sheetText && toAdd.some((item) => !sheetText.includes(item.name.toLowerCase()));
        const onlyTheFreePackage = priced.every((item) => item.name === customer.extension_product);

        if (onlyTheFreePackage) {
            base.status = STATUS.SAME_PACKAGE;
            base.message = `The cancelled package is ${customer.extension_product}, which is already active as the free 10-day package. It is left as it is.`;
        } else if (toAdd.length === 0) {
            base.status = STATUS.ALREADY_RESTORED;
            base.message = `The original package is already effective. The 10-day ${customer.extension_product} is left as it is.`;
        } else {
            base.status = STATUS.READY;
            const names = toAdd.map((item) => `${item.name} (${item.amount.toFixed(2)})`).join(', ');
            base.message = `Add ${names} from the ${base.package_source}. The 10-day ${customer.extension_product} stays active. Balance ${base.balance.toFixed(2)}.`;
            if (differs) base.message += ` The sheet Last Package column says ${base.sheet_last_package}.`;
        }
        rows.push(base);
    }
    return rows;
};

const summarize = (rows) => ({
    total_customers: rows.length,
    ready: rows.filter((row) => row.status === STATUS.READY).length,
    already_handled: rows.filter((row) => row.status === STATUS.ALREADY_HANDLED).length,
    already_restored: rows.filter((row) => row.status === STATUS.ALREADY_RESTORED).length,
    not_found: rows.filter((row) => row.status === STATUS.NOT_FOUND).length,
    no_original_package: rows.filter((row) => row.status === STATUS.NO_PACKAGE).length,
    account_not_active: rows.filter((row) => row.status === STATUS.NOT_ACTIVE).length,
    same_as_10_day: rows.filter((row) => row.status === STATUS.SAME_PACKAGE).length,
    charge_total: Number(rows.filter((row) => row.status === STATUS.READY).reduce((sum, row) => sum + row.charge, 0).toFixed(2)),
});

const createPreview = async (buffer, originalName) => {
    const now = Date.now();
    for (const [id, preview] of previews) {
        if (now - preview.createdAt > PREVIEW_TTL_MS) previews.delete(id);
    }
    const customers = parseCustomers(buffer, originalName);
    if (customers.length === 0) {
        const error = new Error('No rows with Contact Code or Account Number were found');
        error.statusCode = 400;
        throw error;
    }
    const rows = await buildPreviewRows(customers);
    const id = crypto.randomBytes(8).toString('hex');
    const summary = summarize(rows);
    previews.set(id, { id, fileName: originalName, createdAt: Date.now(), rows, summary });
    return { preview_id: id, file_name: originalName, summary, rows };
};

const packageLabel = (row) => (row.restore_packages || []).map((item) => item.name).join(', ');

const PREVIEW_FIELDS = [
    { label: 'Contact Code', value: 'contact_code' },
    { label: 'Account Number', value: 'account_number' },
    { label: 'Name', value: 'name' },
    { label: 'Balance', value: 'balance' },
    { label: '10-day Package', value: 'extension_product' },
    { label: '10-day Ends', value: 'extension_ends' },
    { label: 'Packages To Restore', value: packageLabel },
    { label: 'Charge', value: 'charge' },
    { label: 'Sheet Last Package', value: 'sheet_last_package' },
    { label: 'Status', value: 'status' },
    { label: 'Detail', value: 'message' },
];

const getPreviewCsv = (previewId) => {
    const preview = previews.get(previewId);
    if (!preview) return null;
    return parse(preview.rows, { fields: PREVIEW_FIELDS });
};

const createOriginalPackages = async (row, packages) => {
    if (packages.length === 0) return [];
    await crmRequest('POST', `/contacts/${row.contact_id}/services`, {
        account_id: row.account_id,
        scheduled_date: null,
        services: packages.map((item) => ({
            price_terms_id: item.price_terms_id,
            product_id: item.id,
            quantity: 1,
        })),
    });
    return packages.map((item) => item.name);
};

const executeCustomer = async (row) => {
    const result = {
        contact_code: row.contact_code,
        account_number: row.account_number,
        name: row.name,
        outcome: 'failed',
        restored: [],
        extension_cancelled: '',
        message: '',
    };
    try {
        const services = await crmGetAll(`/contacts/${row.contact_id}/services`);
        const effectiveNames = new Set(
            services.filter((service) => String(service.state || '').toUpperCase() === 'EFFECTIVE').map((service) => service.product?.name)
        );
        const toAdd = (row.restore_packages || []).filter((item) => item.name !== row.extension_product && !effectiveNames.has(item.name));
        if (toAdd.length === 0) {
            result.outcome = 'skipped';
            result.message = `Nothing else to add. The 10-day ${row.extension_product} was left active.`;
            return result;
        }
        result.restored = await createOriginalPackages(row, toAdd);
        result.outcome = 'restored';
        result.message = `Added ${result.restored.join(', ')}. The 10-day ${row.extension_product} was left active.`;
        return result;
    } catch (error) {
        result.message = error.message || 'CRM request failed';
        return result;
    }
};

const startJob = async ({ previewId, startedBy = '' }) => {
    const preview = previews.get(previewId);
    if (!preview) {
        const error = new Error('Preview expired or not found. Upload the file again.');
        error.statusCode = 404;
        throw error;
    }
    const running = [...jobs.values()].find((job) => job.status === 'running');
    if (running) {
        const error = new Error('Another package restore is still running');
        error.statusCode = 409;
        throw error;
    }
    const ready = preview.rows.filter((row) => row.status === STATUS.READY);
    if (ready.length === 0) {
        const error = new Error('No customers are ready to restore');
        error.statusCode = 400;
        throw error;
    }
    const job = {
        id: crypto.randomBytes(8).toString('hex'),
        fileName: preview.fileName,
        startedBy,
        startedAt: Date.now(),
        finishedAt: null,
        status: 'running',
        total: ready.length,
        processed: 0,
        restored: 0,
        skipped: 0,
        failed: 0,
        results: [],
        error: null,
    };
    jobs.set(job.id, job);
    previews.delete(previewId);
    (async () => {
        for (const row of ready) {
            const result = await executeCustomer(row);
            job.results.push(result);
            job.processed += 1;
            if (result.outcome === 'restored') job.restored += 1;
            else if (result.outcome === 'skipped') job.skipped += 1;
            else job.failed += 1;
        }
        job.status = 'completed';
        job.finishedAt = Date.now();
    })().catch((error) => {
        job.status = 'failed';
        job.error = error.message;
        job.finishedAt = Date.now();
    });
    return job;
};

const getJob = (jobId) => jobs.get(jobId) || null;

const RESULT_FIELDS = [
    { label: 'Contact Code', value: 'contact_code' },
    { label: 'Account Number', value: 'account_number' },
    { label: 'Name', value: 'name' },
    { label: 'Outcome', value: 'outcome' },
    { label: 'Restored', value: (row) => (row.restored || []).join(', ') },
    { label: '10-day Cancelled', value: 'extension_cancelled' },
    { label: 'Detail', value: 'message' },
];

const getJobResultsCsv = (jobId) => {
    const job = jobs.get(jobId);
    if (!job) return null;
    return parse(job.results, { fields: RESULT_FIELDS });
};

module.exports = {
    createPreview,
    getPreviewCsv,
    startJob,
    getJob,
    getJobResultsCsv,
};
