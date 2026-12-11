# 罗盘三店经营数据采集

油猴脚本在已登录的电商罗盘页面监听经营概况和商品列表，通过 `GM_xmlhttpRequest` 分批上报。本机总控按店铺 ID 归档到 SQLite，通过 SSE 更新页面。总控采用 React 渲染，Web 和 Electron 入口共用同一套界面和本机服务。 [electron-vite-react](https://github.com/electron-vite/electron-vite-react)

## 启动和查看

1. 使用 Node.js 22.13 或更新版本，在项目根目录运行 `npm ci` 和 `npm run server`。
2. 打开 [罗盘采集总控](http://127.0.0.1:28889/)，通过右上角入口安装或更新油猴脚本。
3. 在已登录的浏览器打开 [电商罗盘经营概览](https://compass.jinritemai.com/shop)，展开采集面板，选择实时、近1天、近7天、近30天、狂欢季或自定义。自定义最晚选到昨天，起止日期都计入，最多 31 天。狂欢季使用在罗盘中实际选择过的活动。点击「一键采集三店」后，每家店先按所选区间采集经营概况，再打开同店的商品列表采集，完成两项后才切换到下一家。
4. 自动同步会将回包发送到总控。切换到手动同步时，在需要上报时点击「立即同步」。清除缓存只针对油猴脚本待同步队列。
5. 回到总控，选择全部店铺或单家店铺。「经营概况」展示交易、结算、退款和流量指标，「商品列表」展示各店最近一次成功归档的商品页。完整回包可在「采集归档」查看。

| 本机入口 | 内容 |
| --- | --- |
| [经营概况](http://127.0.0.1:28889/api/compass/operation-status) | 各店最新指标和 `core_index_v3` 的分页回包。可用 `shopId` 筛选，用 `nextBefore` 继续查询 |
| [商品列表](http://127.0.0.1:28889/api/compass/products) | 各店最近一次成功归档的商品列表页，可用 `shopId` 筛选 |
| [采集状态](http://127.0.0.1:28889/api/compass/status) | 已识别店铺及各店采集记录数 |
| [采集记录](http://127.0.0.1:28889/api/compass/events?limit=50) | 请求路径、方法、时间和归属店铺，支持 `shopId`、归档类型 `kind=overview` 或 `kind=products` 和游标 |

经营概况归档 `GET /compass_api/shop/common/homepage/core_index_v3` 的脱敏 JSON 和日期、售卖类型、指标等查询条件。罗盘「指标配置」全选时，验证过的回包包含 48 项经营指标。历史归档保存在 `backend/data/compass.sqlite`。

用 `npm test` 验证采集和归档，用 `npm run build` 构建 Web、Electron 主进程和 preload。需要启动桌面入口时，单独运行 `npm run desktop`。若通过 `PORT` 修改服务端口，同步修改脚本的本机地址。

## 商品列表监听

在罗盘打开「商品 → 商品列表」，照常使用日期、筛选和分页。油猴脚本监听页面发起的商品列表、可选日期和指标配置请求，按当前店铺同步脱敏回包。商品指标和页数以罗盘实际返回为准。

三店任务的商品阶段沿用商品页自身的筛选，收到并处理首次有效的列表回包后完成。列表为空也算有效回包。手动翻页仍会归档后续页。

在总控打开「商品列表」，查看各店最近一次归档的日期、页码、商品和指标。展开商品指标可查看该商品实际收到的指标。需要查看此前的分页或原始回包时，进入「采集归档」，把「归档类型」切到「商品列表」。

## 油猴脚本自动更新

旧版脚本需要先覆盖安装一次 **0.6.1** 或更新版本，可用总控右上角的更新入口，也可从 GitHub 安装。 [GitHub 脚本安装入口](https://raw.githubusercontent.com/xiaomingxinggit/DouyinShopDataAggregationPlatform/refs/heads/master/frontend/src/compass_collector.user.js)

在 Tampermonkey 的「脚本更新」设置中启用定期检查和「自动安装」。后续发布脚本时提高 `@version` 并推送到 GitHub 的 `master` 分支，Tampermonkey 会在下次检查时下载并安装新版。 [Tampermonkey 更新设置](https://www.tampermonkey.net/changelog.php?locale=en&more=true&show=dhdg)

## 定时采集

在已登录的罗盘经营概览页展开面板，选择采集周期，输入整数分钟数后点击「启用定时」。到达间隔后，脚本按当前周期运行一次三店采集。上一轮还在采集时会等待，页面休眠后恢复也只触发一轮。

让当前标签页保持打开。切店刷新会保留定时配置，可随时点击「更新间隔」重新计时，或点击「暂停定时」停止后续任务。采集结果沿用当前的自动或手动同步模式。

## 钉钉三店经营汇总

在项目根目录创建 `.env`，填入钉钉群机器人的完整 Webhook 地址与加签密钥。Git 会忽略此文件。Web、Electron 和手动试发共用这份配置。

```dotenv
DINGTALK_WEBHOOK_URL=https://oapi.dingtalk.com/robot/send?access_token=你的访问令牌
DINGTALK_SECRET=你的SEC加签密钥
```

重启 Web 或 Electron 总控，并安装当前版本的油猴脚本。在罗盘选择周期并点击「一键采集三店」。同一任务的三家店铺都完成经营概况和商品列表归档后，后台会向钉钉群发送这一轮的经营与商品汇总。手动同步模式下，点「立即同步」后才会发送。

汇总按店铺分段，列出经营指标及归档商品页的商品名称、ID、支付金额、成交订单数、曝光和点击人数。单条消息容纳不下时会续发商品明细，发送失败后从未确认的部分继续。每店商品页的日期、页码和采集时间会随明细一并发送。

需要补发时，点总控右上角的「手动推送钉钉」。弹窗会展示最近一个三家店都已有经营归档的周期，以及各店最近一次商品列表归档。提交使用预览中的商品页，缺少归档的店铺会在汇总中标明。点击「推送到钉钉」后，可以查看是否已入队或是否所有消息都已被钉钉接受。

单独验证 Webhook 时，在项目根目录运行 `npm run dingtalk:send` 发送测试文本，或运行 `npm run dingtalk:send -- "自定义消息"` 发送指定文本。 [钉钉自定义机器人群消息接口](https://open.dingtalk.com/document/development/custom-robots-send-group-messages)
