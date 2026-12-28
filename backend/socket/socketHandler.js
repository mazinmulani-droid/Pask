const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Message = require('../models/Message');
const { DMMessage } = require('../models/DirectMessage');
const { isMember, getChannelFor, getConversationFor } = require('../middleware/access');
const { dispatchMessageToBots } = require('./botGateway');

const connectedUsers = new Map(); // userId -> socketId
// voiceRooms: channelId -> Map(userId -> { username, avatar, muted, deafened })
const voiceRooms = new Map();

const initializeSocket = (io) => {
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      if (!token) return next(new Error('Authentication error'));
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.userId).select('-password');
      if (!user) return next(new Error('User not found'));
      socket.user = user;
      next();
    } catch (err) {
      next(new Error('Authentication error'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socket.user._id.toString();
    connectedUsers.set(userId, socket.id);

    socket.join(`user:${userId}`);
    User.findByIdAndUpdate(userId, { status: 'online' })
      .then(() => io.emit('user:statusChange', { userId, status: 'online' }))
      .catch((err) => console.error('Could not set status:', err.message));

    // One bad event must never stop the server for everyone.
    const on = (event, handler) => socket.on(event, async (...args) => {
      try {
        await handler(...args);
      } catch (err) {
        console.error(`Socket event ${event} failed:`, err.message);
        socket.emit('error', { message: 'Something went wrong' });
      }
    });

    // ── Server / Channel rooms ──────────────────────────────
    on('server:join', async (serverId) => {
      if (await isMember(userId, serverId)) socket.join(`server:${serverId}`);
    });
    on('channel:join', async (channelId) => {
      if (await getChannelFor(userId, channelId)) socket.join(`channel:${channelId}`);
    });
    on('channel:leave', (channelId) => socket.leave(`channel:${channelId}`));

    // ── Server channel messages ─────────────────────────────
    on('message:send', async (data) => {
      try {
        const { content, channelId, replyTo } = data;
        if (!content?.trim()) return;
        const channel = await getChannelFor(userId, channelId);
        if (!channel) return;
        const message = new Message({
          content: content.trim(),
          author: socket.user._id,
          channel: channel._id,
          server: channel.server,
          replyTo: replyTo || null,
        });
        await message.save();
        await message.populate('author', 'username avatar status');
        io.to(`channel:${channelId}`).emit('message:new', message);
        dispatchMessageToBots(message, channel);
      } catch (err) {
        socket.emit('error', { message: 'Failed to send message' });
      }
    });

    on('message:delete', async (data) => {
      try {
        const message = await Message.findById(data.messageId);
        if (!message || String(message.author) !== userId) return;
        if (!await getChannelFor(userId, message.channel)) return;
        message.isDeleted = true;
        await message.save();
        io.to(`channel:${message.channel}`).emit('message:deleted', { messageId: data.messageId });
      } catch (err) {
        socket.emit('error', { message: 'Failed to delete message' });
      }
    });

    on('message:edit', async (data) => {
      try {
        const message = await Message.findById(data.messageId);
        if (!message || String(message.author) !== userId) return;
        if (!await getChannelFor(userId, message.channel)) return;
        message.content = data.content;
        message.editedAt = new Date();
        await message.save();
        await message.populate('author', 'username avatar status');
        io.to(`channel:${message.channel}`).emit('message:updated', message);
      } catch (err) {
        socket.emit('error', { message: 'Failed to edit message' });
      }
    });

    // ── Typing indicators ───────────────────────────────────
    on('typing:start', (data) => {
      if (!socket.rooms.has(`channel:${data.channelId}`)) return;
      socket.to(`channel:${data.channelId}`).emit('typing:update', {
        userId, username: socket.user.username, channelId: data.channelId, isTyping: true,
      });
    });
    on('typing:stop', (data) => {
      if (!socket.rooms.has(`channel:${data.channelId}`)) return;
      socket.to(`channel:${data.channelId}`).emit('typing:update', {
        userId, username: socket.user.username, channelId: data.channelId, isTyping: false,
      });
    });

    // ── DM: join a conversation room ────────────────────────
    on('dm:join', async (conversationId) => {
      if (await getConversationFor(userId, conversationId)) socket.join(`dm:${conversationId}`);
    });
    on('dm:leave', (conversationId) => socket.leave(`dm:${conversationId}`));

    on('dm:send', async (data) => {
      try {
        const { conversationId, content, replyTo } = data;
        if (!content?.trim()) return;
        const convo = await getConversationFor(userId, conversationId);
        if (!convo) return;
        const message = new DMMessage({
          conversation: convo._id,
          author: socket.user._id,
          content: content.trim(),
          replyTo: replyTo || null,
          readBy: [socket.user._id],
        });
        await message.save();
        await message.populate('author', 'username avatar status');
        convo.lastMessage = message._id;
        convo.lastActivityAt = new Date();
        await convo.save();
        io.to(`dm:${conversationId}`).emit('dm:new', message);
        const otherId = convo.participants.find(p => p.toString() !== userId)?.toString();
        if (otherId) {
          io.to(`user:${otherId}`).emit('dm:notification', {
            conversationId,
            message,
            from: { _id: userId, username: socket.user.username, avatar: socket.user.avatar },
          });
        }
      } catch (err) {
        socket.emit('error', { message: 'Failed to send DM' });
      }
    });

    on('dm:typing:start', (conversationId) => {
      if (!socket.rooms.has(`dm:${conversationId}`)) return;
      socket.to(`dm:${conversationId}`).emit('dm:typing:update', {
        userId, username: socket.user.username, conversationId, isTyping: true,
      });
    });
    on('dm:typing:stop', (conversationId) => {
      if (!socket.rooms.has(`dm:${conversationId}`)) return;
      socket.to(`dm:${conversationId}`).emit('dm:typing:update', {
        userId, username: socket.user.username, conversationId, isTyping: false,
      });
    });

    on('dm:read', async (conversationId) => {
      if (!await getConversationFor(userId, conversationId)) return;
      await DMMessage.updateMany(
        { conversation: conversationId, readBy: { $ne: socket.user._id } },
        { $addToSet: { readBy: socket.user._id } }
      );
      socket.to(`dm:${conversationId}`).emit('dm:read:ack', { conversationId, userId });
    });

    on('friend:request:sent', async (targetUserId) => {
      const targetSocketId = connectedUsers.get(targetUserId);
      if (targetSocketId) {
        io.to(`user:${targetUserId}`).emit('friend:request:received', {
          from: { _id: userId, username: socket.user.username, avatar: socket.user.avatar },
        });
      }
    });

    on('status:change', async (status) => {
      await User.findByIdAndUpdate(userId, { status }, { runValidators: true });
      io.emit('user:statusChange', { userId, status });
    });

    // ── VOICE ROOMS ─────────────────────────────────────────

    // Join voice channel
    on('voice:join', async ({ channelId }) => {
      const channel = await getChannelFor(userId, channelId);
      if (!channel) return;
      const serverId = channel.server.toString();

      // Leave any previous voice room first
      leaveVoiceRoom(socket, userId, io);

      if (!voiceRooms.has(channelId)) voiceRooms.set(channelId, new Map());
      const room = voiceRooms.get(channelId);

      const member = {
        userId,
        username: socket.user.username,
        avatar: socket.user.avatar,
        muted: false,
        deafened: false,
      };
      room.set(userId, member);
      socket.join(`voice:${channelId}`);
      socket.voiceChannelId = channelId;
      socket.voiceServerId = serverId;

      // Send current members to the joiner
      socket.emit('voice:members', {
        channelId,
        members: Array.from(room.values()),
      });

      // Notify others
      socket.to(`voice:${channelId}`).emit('voice:userJoined', { channelId, member });
      // WebRTC: tell joiner to initiate offers with existing peers
      const existingPeers = Array.from(room.keys()).filter(id => id !== userId);
      socket.emit('voice:existingPeers', { channelId, peerIds: existingPeers });

      // Broadcast updated voice state to server channel list
      io.to(`server:${serverId}`).emit('voice:roomUpdate', {
        channelId,
        members: Array.from(room.values()),
      });
    });

    // Leave voice channel
    on('voice:leave', () => {
      leaveVoiceRoom(socket, userId, io);
    });

    // Mute/unmute
    on('voice:mute', ({ channelId, muted }) => {
      const room = voiceRooms.get(channelId);
      if (!room || !room.has(userId)) return;
      room.get(userId).muted = muted;
      io.to(`voice:${channelId}`).emit('voice:stateChange', { channelId, userId, muted, deafened: room.get(userId).deafened });
    });

    // Deafen/undeafen
    on('voice:deafen', ({ channelId, deafened }) => {
      const room = voiceRooms.get(channelId);
      if (!room || !room.has(userId)) return;
      const member = room.get(userId);
      member.deafened = deafened;
      if (deafened) member.muted = true; // auto-mute when deafened
      io.to(`voice:${channelId}`).emit('voice:stateChange', { channelId, userId, muted: member.muted, deafened });
    });

    // WebRTC signaling: only between two people in the same voice room
    const voicePeer = (channelId, targetId) => {
      const room = voiceRooms.get(channelId);
      return room?.has(userId) && room.has(targetId) ? connectedUsers.get(targetId) : null;
    };
    on('voice:offer', ({ targetId, offer, channelId }) => {
      const targetSocketId = voicePeer(channelId, targetId);
      if (targetSocketId) {
        io.to(targetSocketId).emit('voice:offer', { fromId: userId, offer, channelId });
      }
    });

    on('voice:answer', ({ targetId, answer, channelId }) => {
      const targetSocketId = voicePeer(channelId, targetId);
      if (targetSocketId) {
        io.to(targetSocketId).emit('voice:answer', { fromId: userId, answer, channelId });
      }
    });

    on('voice:ice', ({ targetId, candidate, channelId }) => {
      const targetSocketId = voicePeer(channelId, targetId);
      if (targetSocketId) {
        io.to(targetSocketId).emit('voice:ice', { fromId: userId, candidate, channelId });
      }
    });

    // ── Disconnect ──────────────────────────────────────────
    socket.on('disconnect', async () => {
      try {
        leaveVoiceRoom(socket, userId, io);
        // Another tab may still be open
        const otherTabs = await io.in(`user:${userId}`).fetchSockets();
        if (otherTabs.length) {
          if (connectedUsers.get(userId) === socket.id) connectedUsers.set(userId, otherTabs[0].id);
          return;
        }
        connectedUsers.delete(userId);
        await User.findByIdAndUpdate(userId, { status: 'offline' });
        io.emit('user:statusChange', { userId, status: 'offline' });
      } catch (err) {
        console.error('Disconnect failed:', err.message);
      }
    });
  });
};

function leaveVoiceRoom(socket, userId, io) {
  const { voiceChannelId: channelId, voiceServerId: serverId } = socket;
  const room = voiceRooms.get(channelId);
  if (!room) return;
  room.delete(userId);
  socket.leave(`voice:${channelId}`);
  socket.voiceChannelId = null;

  io.to(`voice:${channelId}`).emit('voice:userLeft', { channelId, userId });
  if (room.size === 0) voiceRooms.delete(channelId);
  io.to(`server:${serverId}`).emit('voice:roomUpdate', { channelId, members: Array.from(room.values()) });
}

module.exports = { initializeSocket, connectedUsers, voiceRooms };
