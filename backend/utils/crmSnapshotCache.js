const mongoose = require('mongoose');

const CONTACT_PROJECTION = {
  _id: 0,
  contact_id: 1,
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
  sales_model: 1,
};

const DEVICE_PROJECTION = {
  _id: 0,
  electronic_id: 1,
  serial_number: 1,
  'provisioning.serial_number': 1,
  'product.name': 1,
  custom_fields: 1,
  'ownership.id': 1,
};

const REFRESH_MS = 10 * 60 * 1000;

let contactsById = new Map();
let devicesByOwner = new Map();
let ready = false;
let loading = null;
let timer = null;

const loadContacts = async () => {
  const next = new Map();
  const cursor = mongoose.connection.db.collection('ContactProfiles')
    .find({}, { projection: CONTACT_PROJECTION })
    .batchSize(5000);
  for await (const doc of cursor) {
    if (doc.contact_id) next.set(doc.contact_id, doc);
  }
  return next;
};

const loadDevices = async () => {
  const next = new Map();
  const cursor = mongoose.connection.db.collection('Devices')
    .find({}, { projection: DEVICE_PROJECTION })
    .batchSize(5000);
  for await (const doc of cursor) {
    const ownerId = doc.ownership?.id;
    if (!ownerId) continue;
    const list = next.get(ownerId) || [];
    list.push(doc);
    next.set(ownerId, list);
  }
  return next;
};

const refreshSnapshot = async () => {
  if (loading) return loading;
  loading = (async () => {
    const started = Date.now();
    const [contacts, devices] = await Promise.all([loadContacts(), loadDevices()]);
    contactsById = contacts;
    devicesByOwner = devices;
    ready = true;
    console.log(`CRM snapshot cache refreshed: ${contacts.size} contacts, ${devices.size} device owners in ${Date.now() - started} ms`);
    return true;
  })().finally(() => {
    loading = null;
  });
  return loading;
};

const startSnapshotRefresh = () => {
  if (timer) return;
  refreshSnapshot().catch((err) => {
    console.error('CRM snapshot cache refresh failed:', err.message);
  });
  timer = setInterval(() => {
    refreshSnapshot().catch((err) => {
      console.error('CRM snapshot cache refresh failed:', err.message);
    });
  }, REFRESH_MS);
  if (typeof timer.unref === 'function') timer.unref();
};

const ensureSnapshotReady = async () => {
  if (ready) return true;
  await refreshSnapshot();
  return ready;
};

const isSnapshotReady = () => ready;

const getContact = (contactId) => contactsById.get(contactId) || null;

const getDevices = (contactId) => devicesByOwner.get(contactId) || [];

const getAllContacts = () => contactsById;

module.exports = {
  CONTACT_PROJECTION,
  startSnapshotRefresh,
  ensureSnapshotReady,
  isSnapshotReady,
  getContact,
  getDevices,
  getAllContacts,
};
