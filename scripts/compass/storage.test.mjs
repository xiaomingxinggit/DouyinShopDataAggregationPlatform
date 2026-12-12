import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { runCompass } from './task.mjs'
import { shopIds, shopNames } from './shops.mjs'
import { isFileLoadingAllowed, resolveConfig } from 'vite'

test('连接设置不复用或清除参考项目的配对文件', { skip: process.platform !== 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'compass-pairing-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const old = join(root, 'PersonalAI', 'Compass')
  await mkdir(old, { recursive: true })
  const file = join(old, 'playwright-token.dpapi')
  await writeFile(file, 'fixture')
  const source = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { createTokenStore } from './scripts/web/token.mjs'
    const store = createTokenStore()
    console.log(await store.source())
    await store.clear()
  `], { encoding: 'utf8', env: { ...process.env, LOCALAPPDATA: root, PLAYWRIGHT_MCP_EXTENSION_TOKEN: '' } })
  assert.equal(source.trim(), 'manual')
  assert.equal(await readFile(file, 'utf8'), 'fixture')
})

test('Web 和桌面开发服务均禁止静态访问数据库、旧环境文件和导出报表', async () => {
  for (const configFile of ['vite.config.ts', 'vite.desktop.config.ts']) {
    const config = await resolveConfig({ configFile, envFile: false }, 'serve')
    assert.equal(config.envDir, false)
    for (const path of ['.env', '.env.dingtalk.local', 'backend/data/compass.sqlite', 'backend/data/compass.sqlite-wal',
      'output/compass/report.json', 'output/migration-backup/old.zip']) {
      assert.equal(isFileLoadingAllowed(config, config.root + '/' + path), false, configFile + ' ' + path)
    }
    assert.equal(isFileLoadingAllowed(config, config.root + '/src/main.tsx'), true)
  }
})

test('在原数据库独立归档三店，不改动旧采集表或依赖导出文件', async t => {
  const root = await mkdtemp(join(tmpdir(), 'compass-migration-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'backend/data'), { recursive: true })
  const file = join(root, 'backend/data/compass.sqlite')
  const legacy = new DatabaseSync(file)
  legacy.exec(`
    CREATE TABLE capture_events (sequence INTEGER PRIMARY KEY, event_json TEXT NOT NULL);
    INSERT INTO capture_events VALUES (7, '{"old":true}');
    PRAGMA user_version = 7;
  `)
  legacy.close()

  const id = await runCompass({ from: '2024-01-01', to: '2024-01-01', scope: '全店' }, {
    root, log: () => {},
    connect: collect => collect(async () => [{
      status: 200, selectedKeys: ['pay_cnt'],
      body: JSON.stringify({ st: 0, data: { module_data: { homepage_core_index: {
        compass_general_multi_index_card_value: { data: [{ pay_cnt: { index_value: { value: { value: 0, unit: 5 } } } }] },
      } } } }),
    }]),
  })
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    assert.equal(db.prepare('SELECT event_json FROM capture_events WHERE sequence = 7').get().event_json, '{"old":true}')
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7)
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'compass_reports'").get(), '新报表必须存入原 SQLite 库')
    const rows = db.prepare('SELECT * FROM compass_reports ORDER BY rowid').all()
    assert.deepEqual(rows.map(r => [r.kind, r.shop_id, r.shop]), shopNames.map(shop => ['overview', shopIds[shop], shop]))
    assert.equal(rows.at(-1).id, id)
    assert.equal(JSON.parse(rows[0].report_json).reports[0].values.pay_cnt, '0')
    assert.deepEqual(await readdir(root), ['backend'])
  } finally {
    db.close()
  }
})
