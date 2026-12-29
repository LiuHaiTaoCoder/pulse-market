# 本地全市场初筛

该功能读取 [Financial-API marketdb](https://github.com/Hithink-Tech-Org/Financial-API/tree/HEAD/python/toolkit/marketdb) 中已经同步好的本地 DuckDB 文件。数据源为前复权视图 `v_daily_qfq`，使用 `thscode, date, open, high, low, close, volume`。程序不主动下载全市场文件，不访问用户目录寻找数据库。

先确认数据库来源可信、数据使用已获授权，并停止另一个正在对该文件写入的程序。以下命令从 `apps` 或解压目录运行，替换示意路径。

```powershell
python -m venv api-python/.venv-archive
api-python/.venv-archive/Scripts/python.exe -m pip install -r api-python/requirements-archive.txt
api-python/.venv-archive/Scripts/python.exe api-python/server.py --market-db "D:/path/to/market.duckdb" --port 8767
```

访问 [本地初筛](http://127.0.0.1:8767/)。仅指定数据库时只打开日线筛选页，不读取凭据。若已配置同花顺，可在同一启动命令加 `--live`，在盘后选股页切换候选范围。

- 数据库以只读方式打开，禁用 DuckDB 外部访问和自动扩展加载。只接受服务启动时指定的本地文件。更新数据前先停止本机服务，完成同步后再启动。截止日期和初筛表在服务进程生命周期内固定。
- 以北京时间 15:00 为当日截止线，截取库中已结束的最近 20 个不同交易日。覆盖数指这 20 天出现过的有效代码数。入选要求每天有且只有一根合规日线、成交量为正。少于 20 个交易日无法生成筛选表。单次范围最多 20 万行，超出时拒绝返回部分排序。
- 评分采用横截面百分位，5 日动量占 40%，日量比占 20%，20 日均线偏离占 20%，低波动占 20%。日量比为当日成交量除以前 5 日均量。低波动按最近 10 个收盘收益率的总体标准差反向排序。同值取平均排位。权重是初始研究假设，未经实盘校准。
- `GET /api/v1/screens` 返回当前可选名单和因子，浏览器分页。点击代码或搜索完整代码，`GET /api/v1/stocks/{code}` 返回最多 320 根已收盘有效日线。缺失代码不补模拟数据。统计仅代表用户提供的数据库覆盖范围。
- 使用合成数据库验证可运行 `api-python/.venv-archive/Scripts/python.exe -m unittest discover -s api-python`。尚未核验外部真实库的版本、完整性或全市场查询耗时。
