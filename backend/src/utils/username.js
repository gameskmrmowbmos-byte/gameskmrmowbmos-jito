const User = require('../models/User');

async function uniqueUsernameFromEmail(email) {
  const base =
    email
      .split('@')[0]
      .replace(/[^a-z0-9_.-]/gi, '')
      .toLowerCase()
      .slice(0, 30) || 'user';
  let username = base.length >= 3 ? base : `${base}user`;
  let suffix = 1;
  while (await User.exists({ username })) {
    const tail = String(suffix++);
    username = `${base.slice(0, Math.max(3, 38 - tail.length))}${tail}`;
  }
  return username;
}

module.exports = uniqueUsernameFromEmail;
