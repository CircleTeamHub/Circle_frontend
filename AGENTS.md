# AGENTS.md

## Repository context

This repository is a production Expo / React Native application using Expo Router, TypeScript, React 19, Zustand, OpenIM, LiveKit, Sentry, i18n, and native device capabilities.

Primary verification commands:

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run test:behavior`
- `npm run ci`

## Review guidelines

Perform a strict production-readiness review of each pull request. Focus on real correctness, security, privacy, reliability, performance, testing, and long-term maintainability risks. Review the changed diff in the context of the surrounding code, but keep comments tied to actionable issues in the PR.

Prioritize high-impact findings. Flag P0/P1 issues clearly, and include P2 issues only when they are concrete and likely to matter in production. Do not nitpick formatting, naming, or style unless it can cause a bug, maintenance risk, user-visible regression, or unsafe behavior.

For every finding, include:

- The specific risk or bug.
- Why it matters in production.
- The concrete condition, input, state, or user flow that triggers it when applicable.
- A focused fix direction.
- A test that should cover the issue when a test is reasonable.

Do not rewrite code or propose broad architectural rewrites during review. Recommend minimal, high-value fixes that preserve the PR's intent. Only make code changes when explicitly asked with a follow-up such as `@codex fix ...`.

### Correctness and state consistency

- Check for broken user flows, incorrect assumptions, missing edge cases, stale closures, unsafe async ordering, race conditions, and inconsistent Zustand or component state.
- Pay close attention to auth/session bootstrap, account switching, route guards, realtime message state, unread counts, notification state, call state, optimistic updates, and cache invalidation.
- Verify cleanup for subscriptions, timers, event listeners, websocket/realtime listeners, push notification listeners, media resources, and pending async work.
- Check that optimistic UI updates have rollback or reconciliation paths when API calls fail or realtime events arrive out of order.

### Security and privacy

- Flag leaked tokens, security codes, PII, request bodies, user identifiers, device identifiers, media URLs, or private chat content in logs, errors, analytics, Sentry breadcrumbs, screenshots, or persisted storage.
- Verify sensitive auth material uses secure storage and is not copied into AsyncStorage, MMKV, query strings, navigation params, logs, or client-visible errors.
- Check authorization-sensitive UI flows for trusting client-side state too much. Client checks do not replace backend authorization, but the app must not expose unsafe actions, IDs, or stale permissions casually.
- Review file upload, media rendering, deeplink, QR/scan, WebView, clipboard, camera, location, notification, and share flows for unsafe input handling or privacy leaks.
- Treat dependency or native config changes as security-sensitive when they affect transport, storage, permissions, code loading, build tooling, or network behavior.

### API, reliability, and failure handling

- Check API call error handling, timeout behavior, retry safety, cancellation, idempotency, duplicate submission, and partial failure behavior.
- Do not suggest retries for non-idempotent operations unless the PR also adds deduplication or idempotency keys.
- Verify request and response mapping handles missing, null, malformed, legacy, and newly added fields safely.
- Check that user-facing errors are actionable without exposing internal details.
- Important flows such as login, registration, security code changes, wallet/coin actions, friend requests, group/circle management, chat send/forward/transfer, notifications, and calls need stronger failure handling and tests.

### Performance and scalability

- Look for unnecessary rerenders, unstable dependencies, expensive work in render paths, unbounded list rendering, missing memoization where it matters, repeated API calls, N+1 request patterns, large synchronous storage operations, and media processing on hot UI paths.
- For lists and feeds, check stable keys, pagination, refresh behavior, empty/loading/error states, image sizing, memory usage, and scroll performance.
- For realtime, notification, and call flows, check event storms, duplicate listeners, throttling/debouncing needs, and whether background/foreground transitions are handled safely.
- Suggest optimizations only when they are justified by a plausible production bottleneck.

### UX correctness and accessibility

- Check mobile layout behavior across small screens, safe areas, keyboard states, orientation changes, loading states, disabled states, and network/offline states.
- Verify navigation routes, params, back behavior, modals/sheets, tab badges, deep links, and permission prompts remain coherent.
- Review touch targets, accessibility labels where useful, color contrast, text overflow, and i18n coverage for user-facing strings.

### Observability and debugging

- Important failure paths should include enough context for production debugging without logging secrets or PII.
- Prefer structured, redacted diagnostics for auth, API, realtime, notification, upload, and call failures.
- Flag swallowed errors, generic catch blocks, missing Sentry context for critical failures, and noisy logs that would hide real issues.

### Testing expectations

- Require focused tests for changed business logic, reducers/stores, auth/session behavior, API mappers, idempotency utilities, validation, notification routing, realtime state handling, and critical UI flows.
- For regressions, request tests that would fail before the fix.
- Do not ask for broad snapshot tests as a substitute for behavior tests.
- If a change is hard to test, explain why and suggest a smaller seam or helper extraction only when it materially improves testability.

### Review output style

- Lead with findings, ordered by severity.
- Keep summaries brief and secondary.
- Be direct and specific; avoid vague feedback like "improve error handling" without naming the exact path and failure mode.
- Avoid speculative comments. If a concern depends on an assumption, state the assumption.
- Prefer one precise comment over many overlapping comments.

## 开发规则（写代码时遵守）

上面的 Review guidelines 用于审 PR；这一节约束写代码本身。规则只在这里写一份，其他文档引用这里，不要复制。模块地图见 `MODULE_OVERVIEW.md`。

### 动手前按顺序问

1. 这个改动真的需要吗？需求说不清就先问，不要猜着加功能。
2. `src/components`、`src/features/*`、`src/hooks`、`src/stores`、`src/services/api` 里有没有现成的组件、hook、store、API 函数能直接用？
3. React Native / Expo SDK 自带能力能不能解决？
4. 已安装的依赖能不能解决？新增依赖（尤其是带原生代码、需要 config plugin 或 `patches/` 的）要在 PR 里说明理由。
5. 以上都不行，再写能满足需求的最少代码。

- **防过度防御**：对于几乎不会发生的边界或并发问题，先讲清发生概率并经用户确认后再加处理，严禁为了“理论上更稳”而自行膨胀代码。
- **入口单次校验**：接口响应、深链接、扫码、推送 payload 只在进入 App 的地方（`src/services/api` 映射层、路由参数解析处）校验一次，之后依靠类型系统流转，禁止在各层重复判断。
- **拒绝提前抽象**：单次使用的逻辑就近内联；只有一个实现时不建通用组件、抽象层或工厂。
- **控制复杂度**：非必要不使用 `try/catch`；能由单个函数或组件清晰完成的逻辑，不要强行拆分。
- **修根因**：bug 修在共享的 store / hook / 组件里，不要在某个页面打补丁绕过。
- **有意的简化要写明**：故意不做的事（不分页、不做离线、只缓存最近 N 条等）在代码旁注释写清上限和什么情况下需要升级。
- **永不简化**：输入校验、鉴权和 token 处理、消息与草稿不丢失、隐私数据，不适用以上“少写”原则。

### 一条实现路径

- 同一件事只保留一种实现。iOS / Android / Web 差异用 `Platform.select` 或 `.web.tsx` 等平台文件在最小范围内处理，不复制整套页面逻辑。
- 重构或迁移时不保留旧实现、兼容分支或 fallback；迁移做一半等于没做。
- 后端接口的旧字段 / 新字段兼容只放在 `src/services/api` 的映射层，并写清哪个后端版本之后可以删。

### 账号数据与隐私

- 本地缓存、持久化 store、MMKV 键按当前账号隔离；切换账号或退出登录时由 `src/services/auth/session.ts` 统一清理，不在页面里零散处理。
- token 等凭据只放 `expo-secure-store`，不进 MMKV、AsyncStorage、路由参数、日志（见 `docs/storage-mmkv.md`）。
- 新增的用户可见文案走 i18n，不写死在组件里。

### 可观测性

- 失败上报统一走 `src/observability` 和现有 Sentry，带严重级别；规则见 `docs/observability.md`。
- 不吞错误：catch 之后要么给用户可操作的提示并上报，要么继续抛出。
- 上报内容默认脱敏：不带 token、手机号、邮箱、聊天内容、媒体 URL。
- `console.*` 不作为排障手段（发布包会被剥离，CI 检查）。

### 测试

- 只为说得出名字的用户侧故障写测试：消息或草稿丢失 / 重复、未读数错乱、串号、金币和支付、重复提交、越权操作暴露、隐私泄漏、接口解析失败、崩溃或卡死。
- 样式、动画、布局在真机或模拟器上看，不写快照测试替代行为测试。
- 测试不连真实后端、不等真实时间（mock 接口，用 fake timers）；端到端流程放在 `.maestro/flows`（说明见 `e2e/README.md`）。
- 禁止为了让 CI 变绿而删除测试、加 `.skip`、放宽断言或调高 lint 的 `--max-warnings`。

### 工作流程

- 一个任务一个分支（`feat/...`、`fix/...`），PR 按 `.github/pull_request_template.md` 填写。
- PR 标题和提交信息用 Conventional Commits：`type(scope): 描述`，type 取 `feat|fix|perf|refactor|docs|test|chore|ci|build|revert|style`，描述中英文都可以（CI 检查标题）。
- 提交前本地跑 `npm run ci`，它包含 CI 里 typecheck、lint、单测、行为测试和测试工具契约这些代码检查；Web 导出和浏览器烟测只在 CI 跑。
- 包管理器只用 npm，锁文件只有 `package-lock.json`，用 `npm ci` 安装。
- 不提交构建产物（`dist/`、`.apk`、`.ipa` 等）、日志、压缩包和超过 2 MB 的文件（CI 检查）。
- 影响后续维护的决定（为什么这么做、放弃了什么）写进相关 `docs/` 文档并注明日期，不要只留在 PR 描述里。

### 凭证

- 不读取、打印或提交 `.env*`（`.env.example` 除外）、EAS / App Store / Google Play 凭据、签名文件、本机 Keychain、`git credential` 或浏览器配置。
- 需要密钥时向用户要，或用 `.env.example` 里的占位值；不要自己生成、轮换或吊销线上凭证。
