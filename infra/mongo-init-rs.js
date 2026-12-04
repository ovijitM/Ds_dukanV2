try {
  rs.status();
} catch (_err) {
  rs.initiate({
    _id: 'rs0',
    members: [{ _id: 0, host: '127.0.0.1:27017' }],
  });
}
