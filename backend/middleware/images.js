// The file ending comes from this list, never from the uploaded name.
// Otherwise someone could upload "photo.html" and run scripts on our address.
module.exports = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};
