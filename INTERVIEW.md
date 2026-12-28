# PASK: interview guide

## In 30 seconds
PASK is a small Discord-style chat app. You can create servers and channels, chat live, send private messages, manage roles, join voice rooms and connect bots. It uses MongoDB, Express, React and Node, with Socket.IO for live updates.

## How one message travels
1. The page sends `message:send` through Socket.IO (`frontend/src/components/chat/ChatArea.jsx`).
2. The server checks that the sender may open that channel (`backend/middleware/access.js`).
3. It saves the message in MongoDB.
4. It sends `message:new` to everyone in that channel's room (`backend/socket/socketHandler.js`).

## Ideas to explain
- **REST or Socket.IO?** REST for things you ask for once, such as old messages. Socket.IO for things that arrive by themselves, such as new messages and typing.
- **Rooms:** a room is a list of connections. Sending to `channel:123` reaches only the people viewing that channel.
- **Login:** passwords are hashed with bcrypt. After login the page keeps a signed token (JWT) and sends it with each request.
- **Voice:** sound goes directly between browsers with WebRTC. The server only passes on the messages that set up the call.

## A bug worth telling
Login was checked everywhere, but membership was not. Anyone with an account could join the live room of any channel or private chat if they knew its id. The lesson is the difference between *authentication* (who are you?) and *authorization* (may you do this?). The fix is one file, `access.js`, used by both the REST routes and the live events, plus tests that try to break in.

Other fixes: a badly formed live event could stop the whole server; banned people kept access; the token secret had a fallback value visible on GitHub.

## Questions to expect
- **How would you handle many more users?** Run several servers and add the Socket.IO Redis adapter, so a message on one server reaches people on the others. The voice room list would also move from memory to Redis.
- **What is missing?** A limit on login attempts, message search, and a TURN server for voice on strict networks.
- **Why MongoDB?** It is simple for documents such as messages. Members are stored inside the server document, which is fine for small servers; a very large one would need its own collection.

## Demo
Choose **Enter as nova**, then open a private window and **Enter as ryo**. Type in `#general` in both windows. The demo resets when the server restarts.
