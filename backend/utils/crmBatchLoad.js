const mongoose = require('mongoose');
const snapshot = require('./crmSnapshotCache');

const CONTACT_PROJECTION = snapshot.CONTACT_PROJECTION;

const DEVICE_PROJECTION = {
  _id: 0,
  electronic_id: 1,
  serial_number: 1,
  'provisioning.serial_number': 1,
  'product.name': 1,
  custom_fields: 1,
  'ownership.id': 1,
};

const CHUNK_SIZE = 5000;

const chunkIds = (ids) => {
  const unique = [...new Set((ids || []).filter(Boolean))];
  const chunks = [];
  for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
    chunks.push(unique.slice(i, i + CHUNK_SIZE));
  }
  return chunks;
};

const loadContactsByIds = async (ids) => {
  const byId = new Map();
  if (snapshot.isSnapshotReady()) {
    (ids || []).forEach((id) => {
      const contact = snapshot.getContact(id);
      if (contact) byId.set(id, contact);
    });
    return byId;
  }

  const collection = mongoose.connection.db.collection('ContactProfiles');
  for (const chunk of chunkIds(ids)) {
    const docs = await collection.find(
      { contact_id: { $in: chunk } },
      { projection: CONTACT_PROJECTION }
    ).batchSize(2000).toArray();
    docs.forEach((doc) => {
      if (doc.contact_id && !byId.has(doc.contact_id)) byId.set(doc.contact_id, doc);
    });
  }
  return byId;
};

const loadDevicesByOwnerIds = async (ids) => {
  const byOwner = new Map();
  if (snapshot.isSnapshotReady()) {
    (ids || []).forEach((id) => {
      const devices = snapshot.getDevices(id);
      if (devices.length) byOwner.set(id, devices);
    });
    return byOwner;
  }

  const collection = mongoose.connection.db.collection('Devices');
  for (const chunk of chunkIds(ids)) {
    const docs = await collection.find(
      { 'ownership.id': { $in: chunk } },
      { projection: DEVICE_PROJECTION }
    ).batchSize(2000).toArray();
    docs.forEach((doc) => {
      const ownerId = doc.ownership?.id;
      if (!ownerId) return;
      const list = byOwner.get(ownerId) || [];
      list.push(doc);
      byOwner.set(ownerId, list);
    });
  }
  return byOwner;
};

module.exports = {
  CONTACT_PROJECTION,
  loadContactsByIds,
  loadDevicesByOwnerIds,
};
