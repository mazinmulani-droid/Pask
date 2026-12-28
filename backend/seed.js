/**
 * Sample accounts, one server and a few messages.
 * `npm run demo` uses this by itself. To fill your own empty database: npm run seed
 */
const mongoose = require('mongoose');
const User = require('./models/User');
const Server = require('./models/Server');
const Channel = require('./models/Channel');
const Message = require('./models/Message');
const { DMConversation, DMMessage } = require('./models/DirectMessage');

const PASSWORD = 'password123';
const PEOPLE = [
  ['nova', 'Frontend developer. Coffee first.', '#e8a245'],
  ['ryo', 'Builds things at night.', '#4caf7d'],
  ['zara', 'Designer and colour nerd.', '#6a9fc0'],
  ['kael', 'Systems engineer.', '#c95f5f'],
  ['mira', 'Reads papers, drinks tea.', '#9b59b6'],
];

async function seed() {
  // Never touch a database that already has people in it
  if (await User.exists({})) throw new Error('The database already has users, so nothing was added.');

  const users = await User.create(PEOPLE.map(([username, bio, bannerColor]) => (
    { username, bio, bannerColor, email: `${username}@pask.dev`, password: PASSWORD }
  )));
  const [nova, ryo, zara] = users;
  nova.friends.push(ryo._id);
  ryo.friends.push(nova._id);
  nova.friendRequests.push({ from: zara._id });
  await Promise.all([nova.save(), ryo.save()]);

  const server = await Server.create({
    name: 'Pask Support',
    description: 'Questions, ideas and small talk.',
    owner: nova._id,
    members: users.map((user, i) => ({ user: user._id, role: i === 0 ? 'owner' : i === 1 ? 'admin' : 'member' })),
  });
  const [general] = await Channel.create([
    { name: 'general', type: 'text', server: server._id, category: 'Text Channels', position: 0 },
    { name: 'announcements', type: 'announcement', server: server._id, category: 'Text Channels', position: 1 },
    { name: 'off-topic', type: 'text', server: server._id, category: 'Text Channels', position: 2 },
    { name: 'Lounge', type: 'voice', server: server._id, category: 'Voice Channels', position: 0 },
  ], { ordered: true });

  const minutesAgo = (n) => new Date(Date.now() - n * 60 * 1000);
  await Message.create([
    [ryo, 'Morning! The new build is up.', 42],
    [zara, 'Looks good. Can we make the sidebar a little wider?', 38],
    [nova, 'Yes, I will do it today.', 35],
    [ryo, 'Voice room at 5?', 12],
  ].map(([author, content, ago]) => (
    { author: author._id, content, channel: general._id, server: server._id, createdAt: minutesAgo(ago) }
  )));

  const chat = await DMConversation.create({ participants: [nova._id, ryo._id] });
  const note = await DMMessage.create({ conversation: chat._id, author: ryo._id, content: 'Did you see my review?', readBy: [ryo._id] });
  chat.lastMessage = note._id;
  await chat.save();
}

module.exports = { seed };

if (require.main === module) {
  require('dotenv').config();
  mongoose.connect(process.env.MONGO_URL)
    .then(seed)
    .then(() => console.log(`Added ${PEOPLE.length} accounts. Password for all: ${PASSWORD}`))
    .catch((err) => { console.error(err.message); process.exitCode = 1; })
    .finally(() => mongoose.disconnect());
}
