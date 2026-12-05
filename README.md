# dsh-todo-board

> 包名 `dsh-todo-board`，仓库 `takeboat/dsh-todo-list`。

一个常驻工作台的**待办卡片**：固定在 DeepSeek Harness Web GUI 对话区旁的空白位置，随手记下「时间点 + 要做的事」，随时看得见、随时能改。

![预览](SHOT-CARD.png)

<table>
  <tr>
    <td><img src="SHOT-COLLAPSED.png" alt="收起态" width="300"></td>
    <td><img src="SHOT-PICKER.png" alt="截止时间选择器" width="264"></td>
  </tr>
  <tr>
    <td align="center">默认收起：最近三条</td>
    <td align="center">自建日期时间面板</td>
  </tr>
</table>

## 它做什么

- **常驻卡片**：固定停靠在对话区的左侧或右侧空白，不浮动、不拖动；点标题栏的面板按钮可切换停靠侧。**默认收起成小卡**：标题 + 未完成数 + 最近 3 条待办预览（按逾期→临期→稍后排序）。点小卡任意位置就地展开，点预览行会展开并定位、高亮那条待办——不会跑到角落，也不会找不到。展开/折叠状态记在 `localStorage`。
- **随手记录**：展开卡片后点「记一条」才出现输入框（记完保持展开并保留焦点，方便连记，可点右上折角收起），输入后按 `Enter` 即存（`Shift+Enter` 换行）。清单至少保留两行的可视高度，下方还有内容时边缘会渐隐提示可滚动。
- **截止时间**：输入框里有「今天 / 明天 / 下周 / 自定义」四枚预设芯片，点一下设上、再点取消；「自定义」或「截止日期」芯片会打开自建的月历面板（周一起始、今天描边、时/分下拉），比原生日期控件更好点。同一组预设也出现在每条待办的编辑面板里。
- **时间点驱动排序**：分「逾期 / 临期 24 小时 / 稍后 / 无期限」四组，逾期组带红色时间、窗口角标变红；组内按截止时间，再按创建时间倒序。
- **勾选即完成**：勾上后从清单里消失，收进底部可折叠的「已完成」，可以随时翻看、取消勾选恢复。
- **AI 也能读写**：同一份清单暴露成 5 个工具，可以在对话里让 AI 帮你记一条、列一下、勾掉或删掉。
- **多标签同步**：多个浏览器标签页之间用长轮询同步，增删改 1 秒内互相可见。
- **主题跟随**：颜色、圆角、阴影全部取宿主的 `--dsw-alias-*` 变量，浅色/深色主题自动跟随，无需额外开关。

## 快捷键

`Ctrl/Cmd + Shift + L` 展开 / 收起便签（可在 DSH 的快捷键设置里改键）。

## 在对话里使用

| 工具 | 作用 |
| --- | --- |
| `todo_add` | 记一条：`title` 必填，`note` / `dueAt`（ISO 时间）/ `tags` 可选 |
| `todo_list` | 列出未完成项（`includeCompleted` 可带上已完成，`limit` 默认 50） |
| `todo_update` | 改标题 / 备注 / 截止时间 / 标签 |
| `todo_complete` | 勾选完成，或 `completed: false` 恢复 |
| `todo_remove` | 删除 |

例如：*“帮我记一条：周五 18:00 前把插件调研结论整理好”*，AI 会调用 `todo_add`，便签里立刻出现这一条。

## 安装

这是一个本地开发的 DSH 插件，安装方式是**克隆后链接进 profile**：

```bash
# 1. 克隆（仓库名是 dsh-todo-list，包名是 dsh-todo-board）
git clone git@github.com:takeboat/dsh-todo-list.git ~/workspace/dsh-todo-board

# 2. 装依赖：本包不发布，运行时依赖直接用宿主 dsh 自带的，软链过来即可
cd ~/workspace/dsh-todo-board
DSH_NM="$(npm root -g)/@deepseek-ai/dsh/node_modules"
mkdir -p node_modules/@deepseek-ai
for p in dsh-storage dsh-storage-domain dsh-storage-json dsh-tools; do
  ln -sfn "$DSH_NM/@deepseek-ai/$p" "node_modules/@deepseek-ai/$p"
done
ln -sfn "$DSH_NM/zod" node_modules/zod
```

```bash
# 3. 让 profile 认识这个包
cd ~/.dsh/profiles/web
npm i link:$HOME/workspace/dsh-todo-board
```

```jsonc
// 4. ~/.dsh/profiles/web/package.json
{
  "dependencies": { "dsh-todo-board": "link:/home/fmf/workspace/dsh-todo-board" },
  "dsh": { "profile": { "bundles": [ /* …原有的… */, "dsh-todo-board" ] } }
}
```

5. **重启 `dsh web`**（宿主半 `lib/index.js` 的改动只在重启后生效；客户端半 `lib/client.js` 走热更新，刷新页面即可）。

验证：重启后打开工作台，右侧应出现待办便签；`/dsh-todo-board/api/list` 返回 `{ revision, tasks }`。

## 文件结构

```
dsh-todo-board/
├── lib/index.js        # 宿主半：存储域 + HTTP API + AI 工具
├── lib/client.js       # 客户端半：纯 DOM 卡片（无构建步骤）
├── cordis.patch.yml    # 把插件插进 bundle
├── icon.svg
└── SHOT-*.png          # README 预览图（展开 / 收起 / 日期面板）
```

## 数据存在哪

**SQLite**：单个数据库文件 `$DSH_HOME/storages/todo_board.db`，全局一份清单（不区分会话）。

位置解析跟平台的默认值一致：显式设置了 `DSH_HOME` 就用它，否则回落到 `~/.dsh`——所以无论用 `dsh web` 还是带环境变量的启动脚本，都只有这一个库。早期版本在没导出 `DSH_HOME` 时会错写到 `~/storages/`，现在启动时会自动把那份里的条目合并进标准库（`ON CONFLICT DO NOTHING`，失败只告警、不阻断启动）。

实现方式：插件在自己的 `apply` 里把一个 `kv` 后端（`SqliteTaskStorage`，基于 Node 内置的 `node:sqlite`、WAL 模式）注册到宿主的 storage hub 上，然后把 `todo_board` 域路由到它。上面那层仍然是 `storageDomain`，所以字段校验、写链、域句柄 API 都与原来一致，只有底下换成了 SQL 文件。表结构：

```sql
CREATE TABLE kv_records (
  unit TEXT NOT NULL, table_name TEXT NOT NULL, record_key TEXT NOT NULL,
  version INTEGER NOT NULL, body TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (unit, table_name, record_key)
);
```

条目以 JSON 存在 `body` 里，结构与字段校验仍由领域 schema 负责。首次启动时若发现旧版留下的 `todo_board.json`，会把它整份导入 SQLite，然后把原文件改名为 `todo_board.json.imported` 留档。条目结构：

```jsonc
{
  "id": "…", "title": "…", "note": "…",
  "dueAt": "2026-11-29T10:00:00.000Z" /* 或 null */,
  "completedAt": null, "order": 0, "tags": [],
  "source": "panel" /* 或 "agent" */,
  "createdAt": "…", "updatedAt": "…"
}
```

## HTTP API（供客户端半使用，需登录态）

`/dsh-todo-board/api/` 下的路由都由宿主的 `webserver/authorize` 网关把守（命名路由默认策略 `required`），处理函数里再叠一层 `connection` 校验，未登录返回 `401 {"error":"unauthorized"}`。

这层校验要跨 dsh 版本：`connection.requestRejection` 在 0.2.2 及更早存在，0.2.3 起换成了 `connection.admit`（返回 `{ peer }` 或 `{ rejection }`）。插件先试旧方法、再试新方法，两者都拿不到就放行（前面的宿主网关已经认证过）；探测失败只告警、绝不抛出——处理函数抛异常时宿主会直接回一个空的 `400`，正是升级到 0.2.3 后 API 全挂的表现。读 `connection.admit` 需要 `connection.authentication` 在注入声明里，所以插件用 `ctx.inject(['connection.authentication'], …)` 拿到绑定好的 `admit`。

| 路由 | 说明 |
| --- | --- |
| `GET list` | `{ revision, tasks }` |
| `POST create` | `{ title, note?, dueAt?, tags? }` |
| `POST update` | `{ id, title?, note?, dueAt?, tags?, completed? }` |
| `POST remove` | `{ id }` |
| `GET stream?since=<rev>` | 长轮询（最长 25s），列表有变更即返回新 `revision` |

## 已知边界

- 不做系统通知：逾期只在视觉上提醒（红字、置顶分组、红色角标）。
- 需要 Node ≥ 22.5（`node:sqlite` 内建）；读取期间会生成 `todo_board.db-wal` / `-shm`，属正常。
- 清单是全局一份，不按会话隔离。
- 本期不含「把对话里的计划一键钉进便利贴」，留待后续。

## License

MIT
