const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function load(rel) {
  const filePath = path.join(process.cwd(), rel);
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      baseUrl: process.cwd(),
      paths: { "@/*": ["src/*"] },
    },
    fileName: filePath,
  }).outputText;
  const context = {
    module: { exports: {} },
    exports: {},
    require: (s) => (s.startsWith("@/") ? {} : require(s)),
  };
  context.exports = context.module.exports;
  vm.runInNewContext(transpiled, context, { filename: filePath });
  return context.module.exports;
}

const t = (key, opts) => (opts && opts.name ? `${key}:${opts.name}` : key);

test("interactive: TRACE_LIKE → liked summary", () => {
  const { mapNotificationToRow } = load(
    "src/features/notifications/utils/notification-summary.ts",
  );
  const row = mapNotificationToRow(
    {
      id: "n1",
      type: "TRACE_LIKE",
      content: "",
      read: false,
      createdAt: "2026-06-05T00:00:00Z",
      fromUser: { id: "u2", nickname: "B", avatarUrl: null },
      fromTrace: { id: "t1", excerpt: "body", firstImage: "img1" },
      fromReply: null,
    },
    t,
  );
  assert.equal(row.unread, true);
  assert.equal(row.previewImage, "img1");
  assert.equal(row.title, "B");
});

function like(id, traceId, userId, read = false) {
  return {
    id,
    type: "TRACE_LIKE",
    content: "",
    read,
    createdAt: "2026-06-05T00:00:00Z",
    fromUser: { id: userId, nickname: userId.toUpperCase(), avatarUrl: null },
    fromTrace: { id: traceId, excerpt: "body", firstImage: null },
    fromReply: null,
  };
}

test("likes on the same moment merge into one row at the newest like", () => {
  const { groupTraceLikes } = load(
    "src/features/notifications/utils/notification-summary.ts",
  );
  const comment = { ...like("c1", "t1", "u9"), type: "TRACE_COMMENT" };
  const groups = groupTraceLikes([
    like("n3", "t1", "u3"),
    comment,
    like("n2", "t2", "u2"),
    like("n1", "t1", "u1"),
  ]);
  // VM 里建的数组跨 realm，按 JSON 比内容。
  assert.equal(
    JSON.stringify(groups.map((group) => group.map((n) => n.id))),
    JSON.stringify([["n3", "n1"], ["c1"], ["n2"]]),
  );
});

test("a merged like row counts distinct likers and is unread if any like is", () => {
  const { mapNotificationGroupToRow } = load(
    "src/features/notifications/utils/notification-summary.ts",
  );
  const calls = [];
  const tr = (key, opts) => {
    calls.push([key, opts]);
    return key;
  };
  const row = mapNotificationGroupToRow(
    [like("n3", "t1", "u3", true), like("n2", "t1", "u2"), like("n1", "t1", "u3", true)],
    tr,
  );
  assert.equal(row.id, "n3");
  assert.equal(row.title, "U3");
  assert.equal(row.unread, true);
  assert.equal(row.summary, "notifications.summary.TRACE_LIKE_GROUPED");
  assert.equal(
    JSON.stringify(calls.find(([key]) => key === "notifications.summary.TRACE_LIKE_GROUPED")[1]),
    JSON.stringify({ others: 1 }),
  );
});

test("a single like keeps the plain like row", () => {
  const { mapNotificationGroupToRow } = load(
    "src/features/notifications/utils/notification-summary.ts",
  );
  const row = mapNotificationGroupToRow([like("n1", "t1", "u1", true)], t);
  assert.equal(row.summary, "notifications.summary.TRACE_LIKE");
  assert.equal(row.unread, false);
});

test("interactive: CIRCLE_VERIFICATION_REQUESTED carries invitation id for tap-through", () => {
  const { mapNotificationToRow } = load(
    "src/features/notifications/utils/notification-summary.ts",
  );
  const row = mapNotificationToRow(
    {
      id: "n2",
      type: "CIRCLE_VERIFICATION_REQUESTED",
      content: "",
      read: false,
      createdAt: "2026-06-05T00:00:00Z",
      fromUser: { id: "u3", nickname: "C", avatarUrl: null },
      fromTrace: null,
      fromReply: null,
      fromCircle: { id: "c1", name: "Circle" },
      fromInvitation: { id: "inv9", status: "PENDING" },
    },
    t,
  );
  assert.equal(row.verificationInvitationId, "inv9");
});

test("interactive: non-verification rows have a null verificationInvitationId", () => {
  const { mapNotificationToRow } = load(
    "src/features/notifications/utils/notification-summary.ts",
  );
  const row = mapNotificationToRow(
    {
      id: "n3",
      type: "TRACE_LIKE",
      content: "",
      read: true,
      createdAt: "2026-06-05T00:00:00Z",
      fromUser: { id: "u4", nickname: "D", avatarUrl: null },
      fromTrace: null,
      fromReply: null,
      fromInvitation: null,
    },
    t,
  );
  assert.equal(row.verificationInvitationId, null);
});

test("signup management: post row uses post excerpt and unread count", () => {
  const { mapMyPostToRow } = load(
    "src/features/notifications/utils/my-post-summary.ts",
  );
  const row = mapMyPostToRow(
    {
      id: "p1",
      circleId: "c",
      circleName: "C",
      excerpt: "Hiking",
      firstImage: "img1",
      signupCount: 3,
      unreadSignupCount: 2,
      createdAt: "2026-06-05T00:00:00Z",
    },
    t,
  );
  assert.equal(row.unread, true);
  assert.equal(row.title, "Hiking");
  assert.equal(row.avatarUrl, "img1");
  assert.equal(row.summary, "notifications.signupMgmt.rowWithUnread");
});

test("signup management: post row falls back for untitled posts", () => {
  const { mapMyPostToRow } = load(
    "src/features/notifications/utils/my-post-summary.ts",
  );
  const row = mapMyPostToRow(
    {
      id: "p1",
      circleId: "c",
      circleName: "C",
      excerpt: "",
      firstImage: null,
      signupCount: 0,
      unreadSignupCount: 0,
      createdAt: "2026-06-05T00:00:00Z",
    },
    t,
  );
  assert.equal(row.title, "notifications.signupMgmt.untitledPost");
  assert.equal(row.summary, "notifications.signupMgmt.row");
  assert.equal(row.unread, false);
});

test("interactive: circle signup notification summary", () => {
  const { mapNotificationToRow } = load(
    "src/features/notifications/utils/notification-summary.ts",
  );
  const row = mapNotificationToRow(
    {
      id: "n4",
      type: "CIRCLE_POST_SIGNUP_CREATED",
      content: "",
      read: false,
      createdAt: "2026-06-05T00:00:00Z",
      fromUser: { id: "u2", nickname: "B", avatarUrl: null },
      fromTrace: null,
      fromReply: null,
      fromCircle: null,
      fromInvitation: null,
      fromCirclePost: { id: "p1", excerpt: "Hiking", firstImage: "img1" },
    },
    t,
  );
  assert.equal(row.summary, "notifications.summary.CIRCLE_POST_SIGNUP_CREATED");
});

test("interactive: auto-ended circle post notification routes to signup management", () => {
  const { mapNotificationToRow } = load(
    "src/features/notifications/utils/notification-summary.ts",
  );
  const row = mapNotificationToRow(
    {
      id: "n5",
      type: "CIRCLE_POST_AUTO_ENDED",
      content: "",
      read: false,
      createdAt: "2026-06-05T00:00:00Z",
      fromUser: { id: "author-1", nickname: "Host", avatarUrl: null },
      fromTrace: null,
      fromReply: null,
      fromCircle: null,
      fromInvitation: null,
      fromCirclePost: { id: "p1", excerpt: "Hiking", firstImage: null },
    },
    t,
  );
  assert.equal(row.summary, "notifications.summary.CIRCLE_POST_AUTO_ENDED");
});

test("circle post notifications name the circle the post belongs to", () => {
  const { mapNotificationToRow } = load(
    "src/features/notifications/utils/notification-summary.ts",
  );
  const tCircle = (key, opts) =>
    key === "notifications.summary.withPostCircle"
      ? `「${opts.circle}」${opts.summary}`
      : key;
  const base = {
    id: "n-post",
    type: "CIRCLE_POST_SIGNUP_CREATED",
    content: "",
    read: false,
    createdAt: "2026-11-29T00:00:00Z",
    fromUser: { id: "u2", nickname: "B", avatarUrl: null },
    fromTrace: null,
    fromReply: null,
    fromCircle: null,
  };
  const named = mapNotificationToRow(
    { ...base, fromCirclePost: { id: "p1", excerpt: "x", firstImage: null, circleName: "桌游圈" } },
    tCircle,
  );
  assert.equal(named.summary, "「桌游圈」notifications.summary.CIRCLE_POST_SIGNUP_CREATED");
  // 旧后端不带 circleName:摘要保持原样。
  const legacy = mapNotificationToRow(
    { ...base, fromCirclePost: { id: "p1", excerpt: "x", firstImage: null } },
    tCircle,
  );
  assert.equal(legacy.summary, "notifications.summary.CIRCLE_POST_SIGNUP_CREATED");
});
