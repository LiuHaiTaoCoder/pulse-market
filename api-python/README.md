# 本地行情服务

本服务供单人本机研究，演示和自选股模式使用 Python 3.11+ 标准库。[本地全市场初筛](archive.md)另需 DuckDB。服务只监听 `127.0.0.1`，不接受任意上游地址或从浏览器传入的股票列表，不能直接作为多人或外网服务使用。同机进程也能访问本地行情，建议只在可信设备上使用。

## 运行

东财掘金账户同步默认关闭。运行 `python api-python/server.py --broker demo` 可用虚构数据体验独立账户页。只读策略的适配范围、两类本机口令、配置和停止方式见[东财掘金说明](../docs/eastmoney.md)。

先构建 `web-react`，确保存在 `web-react/dist/index.html`。以下命令从项目根目录（含 `web-react` 和 `api-python` 的目录）运行。

```powershell
python api-python/server.py
```

浏览器访问 <http://127.0.0.1:8765/>。默认模式不读取行情凭据，不发出任何第三方请求，前端生成演示数据。端口占用时可追加 `--port 8766`。按 Ctrl+C 停止。

## 接入授权数据

自行确认数据使用权限与账户配额后，通过本机的凭据管理工具注入以下运行时环境变量。不要将实际密钥放到仓库、命令行参数、前端或截图中。服务不会自动读取 `.env`。

| 名称 | 用途 |
| --- | --- |
| `HITHINK_API_KEY` | 必需。仅作为发往 `fuyao.aicubes.cn` 的请求头 |
| `HITHINK_CODES` | 必需。逗号分隔的 1–10 个不同的完整同花顺 A 股代码，格式为六位数字加 `.SH`、`.SZ` 或 `.BJ`。按代码表核对前缀与后缀 |
| `JIN10_MCP_TOKEN` | 可选。仅发往 `mcp.jin10.com`。用于额外读取金十快讯，不向金十发送自选股代码 |

```powershell
python api-python/server.py --live
```

启用后，浏览器首次请求行情时才访问上游。同花顺收到所配置的自选代码及时间范围。缺失必要配置会拒绝启动。默认仅在内存中处理数据，退出服务后缓存清空。切回演示时停止服务，去掉全部数据源选项重新启动。

## 可选日线持久化

只在已获准将自选股日线写入本机时使用。以下为示意路径，替换为已有私有目录下的专用文件，避开公共目录、源码树和同步盘。

```powershell
python api-python/server.py --live --history-db "D:/private/watchlist.sqlite"
```

- 该选项依赖 `--live` 和有效格式的环境配置。SQLite 文件保存自选代码集合、数据源标识和前复权日线明文，不保存凭据、盘中快照、股票名称、资讯或财务指标。文件访问权限由系统管理。不会自动探查已有数据库。
- 以来源、复权方式、完整股票池集合分开存储。仅调整股票顺序仍可命中。每次重新获取日线成功后，在同一事务中按股票整段替换历史，避免除权前后的两套数据拼接。若只返回部分标的，更新后的批次仅含有效部分。写入失败整批回滚，保留此前批次。
- 冷启动或刷新日线失败时，仅读取同一来源和同一池的历史日线，继续过滤未收盘日期。若日线可用但快照请求失败，临时使用当前日线。两种情况均以 `history_offline` 明示历史模式，只返回日线，名称退回代码，不复用旧快照和快讯。若完全没有可用日线，返回原上游错误。
- 恢复连接后在下次成功轮询时恢复实时来源。停用持久化时移除 `--history-db` 后重启，原文件保留。此文件和 `--market-db` 的只读 DuckDB 文件独立，不能混用。

## 数据口径和边界

| 内容 | 上游与时效 |
| --- | --- |
| 日线 | [批量历史 K 线](https://github.com/Hithink-Tech-Org/Financial-API/blob/HEAD/docs/api/a-share/prices.md#prices-historical-batch)。请求最近 550 个自然日的前复权日 K。北京时间 15 时前仅保留昨日及更早记录，15 时后允许当日收盘数据。按日期升序，仅含正成交量，单位为股。收盘切换时重新拉取，15 时段内缓存 5 分钟，其余时段 1 小时 |
| 快照 | [行情快照](https://github.com/Hithink-Tech-Org/Financial-API/blob/HEAD/docs/api/a-share/prices.md#prices-snapshot)。缓存 15 秒，时间为整批最新上游数据时间，无法确认每只股票最后成交时刻。无有效 OHLC 或零成交量时省略快照 |
| 快讯 | [同花顺 A 股栏目](https://github.com/Hithink-Tech-Org/Financial-API/blob/HEAD/docs/api/news/news-flash.md)先取最新一页，再按原始时间戳与序号获取增量。按 ID 去重。可选金十 MCP 的 `list_flash`。两路分别缓存 30 秒，按发布时间倒序合计保留最近 100 条，不保证补齐断线期间历史或跨源去重 |
| 名称 | [A 股代码表](https://github.com/Hithink-Tech-Org/Financial-API/blob/HEAD/docs/api/meta/tickers-list.md)首 10000 条，筛出自选股名称，缓存 12 小时。缺失时显示完整代码。该表不提供行业字段，板块显示“未分类” |

按需轮询，无人打开页面时不会在后台采集。缓存过期后仍需等待浏览器下一次请求，页面刷新周期和上游发布延迟都会影响数据新鲜度。无独立交易日历校验，休市、停牌、缺失或收盘尚未入库时，最后一根 K 线可能早于预期日期。前复权历史可能随公司行动修订。请根据实际日期判断可用性。

## 本机内部接口

`GET /api/v1/markets` 无参数，返回 `{code, message, data, requestId}`。成功时 `code` 为数字 0，`data` 对应 [Market 类型](../web-react/src/types.ts)。演示模式数组为空，授权模式返回自选池有效部分。时间统一为北京时间，日期格式 `YYYY-MM-DD`，快照和资讯包含 `HH:mm:ss`。快讯 ID 按字符串传递。

`GET /api/v1/profiles/{code}` 仅允许已启用 `--live` 的自选股，使用含交易所后缀的完整代码。未配置标的返回 404。按代码在内存中缓存 30 分钟。估值时间见 `asOf`，财务报告期见 `report`，缺失值保留 null。财务信息独立于日线评分与训练。估值日期按上游返回时间显示，季报从已结束且留出至少一个完整月的季度开始查找。若该期无可用指标，会尝试前一季度，不保证对应最新披露。该接口会额外请求同花顺行情之外的估值和财务数据，使用前确认对应授权。

| warnings 值 | 处理 |
| --- | --- |
| `history_partial` | 忽略日线缺失或无效的标的，选股范围缩小 |
| `history_offline` | `mode` 保持 `live`，界面需标为历史日线，停用盘中提醒 |
| `history_save_failed` | 此次日线未写入，磁盘缓存可能落后 |
| `snapshot_partial` | 缺少快照的标的不提供盘中数据 |
| `names_partial` | 以代码代替缺失的名称 |
| `news_unavailable` | 同花顺快讯不可用 |
| `jin10_unavailable` | 已配置的金十快讯不可用 |

错误时 `data` 为 null，业务码为 HTTP 状态码乘 100。无历史回退时，全部日线失败返回 502，触发限流返回 429。参考[同花顺错误说明](https://github.com/Hithink-Tech-Org/Financial-API/blob/HEAD/docs/api/README.md)，秒限额触发退避，日限额暂停同花顺新请求至北京时间次日。参数或凭据错误停用对应接口至重启，修复配置后再启动。服务不记录凭据、请求 URL 或上游原始响应。

## 合成测试

```powershell
python -m unittest discover -s api-python -v
```

测试使用内存替身、合成临时数据库和临时回环端口，覆盖来源与股票池隔离、重复更新、事务回滚、离线恢复、个股资料权限、快照与日线单位、收盘时间窗口、快讯游标、限流、缓存并发、同源限制和错误分支。未安装 DuckDB 时跳过全市场模块的测试。真实账户的权限、延迟、额度和覆盖范围仍需单独验证。
