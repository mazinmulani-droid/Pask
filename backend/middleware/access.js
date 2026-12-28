const mongoose = require('mongoose');
const Server = require('../models/Server');
const Channel = require('../models/Channel');
const { DMConversation } = require('../models/DirectMessage');

// Every REST route and socket event that touches a chat asks one of these first.
// A banned person stays in the member list, so being listed is not enough.

const isMember = async (userId, serverId) =>
  mongoose.isValidObjectId(serverId) && Boolean(await Server.exists({
    _id: serverId,
    members: { $elemMatch: { user: userId, isBanned: { $ne: true } } },
  }));

/** The channel, or null if it does not exist or this person may not open it. */
const getChannelFor = async (userId, channelId) => {
  if (!mongoose.isValidObjectId(channelId)) return null;
  const channel = await Channel.findById(channelId);
  return channel && await isMember(userId, channel.server) ? channel : null;
};

/** The private conversation, or null if this person is not in it. */
const getConversationFor = async (userId, conversationId) =>
  mongoose.isValidObjectId(conversationId)
    ? DMConversation.findOne({ _id: conversationId, participants: userId })
    : null;

/** Stops live updates for someone who left, was kicked or was banned. */
const closeLiveUpdates = async (io, userId, serverId) => {
  const channels = await Channel.find({ server: serverId }).select('_id');
  io.in(`user:${userId}`).socketsLeave([
    `server:${serverId}`,
    ...channels.flatMap(c => [`channel:${c._id}`, `voice:${c._id}`]),
  ]);
};

module.exports = { isMember, getChannelFor, getConversationFor, closeLiveUpdates };
