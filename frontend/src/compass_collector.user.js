// ==UserScript==
// @name         抖音电商罗盘 单店监听
// @namespace    douyin-shop-data-aggregation-platform
// @version      0.8.0
// @description  监听罗盘经营概况和商品列表，支持三店切换及自动或手动同步。
// @updateURL    https://raw.githubusercontent.com/xiaomingxinggit/DouyinShopDataAggregationPlatform/refs/heads/master/frontend/src/compass_collector.user.js
// @downloadURL  https://raw.githubusercontent.com/xiaomingxinggit/DouyinShopDataAggregationPlatform/refs/heads/master/frontend/src/compass_collector.user.js
// @match        https://compass.jinritemai.com/*
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @grant        GM_deleteValue
// @connect      127.0.0.1
// ==/UserScript==

(() => {
    'use strict';

    const page = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
    const doc = page.document;
    const compass = 'https://compass.jinritemai.com';
    const local = 'http://127.0.0.1:28889/api/compass/';
    const maxBody = 5 * 1024 * 1024;
    const maxPending = 32 * 1024 * 1024;
    const encoder = new TextEncoder();
    const frameTopic = 'compass-collector-frame-v2';
    const documentId = crypto.randomUUID();
    const worldTopic = 'compass-collector-world-' + documentId;
    const corePath = '/compass_api/shop/common/homepage/core_index_v3';
    const productPage = '/shop/commodity/product-list';
    const productListPath = '/compass_api/shop/product/product/product_list';
    const productRoutes = {
        [productListPath]: null,
        '/compass_api/config_center/data_range_v2': ['data_type', 'shop_product_list'],
        '/compass_api/config_center/shop/index_config': ['scene_identity', 'shop_product_list_index_with_ad'],
    };
    const jobKey = 'compass-collector-shop-job';
    const scheduleKey = 'compass-collector-schedule';
    const positionKey = 'compass-collector-panel-position';
    const syncModeKey = 'compass-collector-sync-mode';
    const rangeKey = 'compass-collector-range';
    const customRangeKey = 'compass-collector-custom-range';
    const campaignRangeKey = 'compass-collector-campaign-range';
    const cachePrefix = 'compass-collector-core-event:';
    const summaryPrefix = 'compass-collector-summary:';
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const ranges = { '1': '实时', '20': '近1天', week: '近7天', month: '近30天', promotion: '狂欢季', custom: '自定义' };
    const presetPeriods = {
        '1': { dateType: '1', from: 0, through: 0 },
        '20': { dateType: '20', from: 1, through: 1 },
        week: { dateType: '21', from: 7, through: 1 },
        month: { dateType: '23', from: 30, through: 1 },
    };
    const customDateType = '999';
    const promotionDateType = '100';
    const dayMilliseconds = 24 * 60 * 60 * 1000;
    const minuteMilliseconds = 60 * 1000;
    const shanghaiDate = new Intl.DateTimeFormat('en', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const scheduleTime = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const expectedMetrics = (
        'author_subsidy_amt deposit_pay_amt gpm income_amt net_income_amt net_pay_cnt pay_amt pay_cnt pay_combo_cnt pay_plat_cost_amt '
        + 'pay_qc_plat_coupon_amt pay_ucnt payin3d_pay_ship_amt_rate per_pay_combo_price per_usr_pay_amt product_click_cnt '
        + 'product_click_pay_cnt_ratio product_click_pay_ucnt_ratio product_click_ucnt product_show_click_cnt_ratio '
        + 'product_show_click_ucnt_ratio product_show_cnt product_show_pay_cnt_ratio product_show_pay_ucnt_ratio product_show_ucnt '
        + 'received_refund_amt_rate_pay_time received_return_good_amt_rate_pay_time refund_amt refund_amt_one_hour_pay_time '
        + 'refund_amt_pay_time refund_amt_rate refund_amt_ratio_one_hour_pay_time refund_author_subsidy_amt_pay_amt refund_order_cnt '
        + 'refund_order_cnt_one_hour_pay_time refund_order_cnt_pay_time refund_pay_plat_cost_amt_pay_time refund_pay_qc_plat_coupon_amt_pay_time '
        + 'refunded_pay_amt_pay_time rfndsuc_amt rfndsuc_amt_pay_time saling_refund_amt_rate_pay_time settlement_amt settlement_amt_pay_time '
        + 'settlement_amt_pay_time_14d settlement_amt_pay_time_7d ship_amt ship_refund_amt_rate_pay_time'
    ).split(' ');
    const modal = '#ecom-login-account-modal';
    const shopRow = '[class*="roleItem__"]:not([class*="disabled__"])';
    const accountPath = '/ecomauth/loginv1/get_account_info';
    const hooks = { compass, accountPath, corePath, productPage, productRoutes, maxResponse: maxBody - 16 * 1024 };

    function scoped(target) {
        try {
            return target.location.origin === 'https://compass.jinritemai.com'
                && target.top.location.origin === target.location.origin
                && /^\/shop(?:\/|$)/.test(target.top.location.pathname);
        } catch { return false; }
    }

    function context(target) {
        const doc = target.top.document;
        const label = doc.querySelector('#compass-shop-header [class*="userName-"]');
        return {
            epoch: doc.documentElement?.getAttribute('data-compass-collection-epoch') ?? '',
            name: label?.getClientRects().length ? label.textContent?.trim() ?? '' : '',
        };
    }

    function cleanPayload(value, depth = 0) {
        if (depth >= 25) return null;
        const privateKey = /__proto__|^(?:prototype|constructor|sign|auth|user|device)$|cookie|authorization|password|credential|secret|session|token|signature|nonce|csrf|xsrf|captcha|bogus|verifyfp|fingerprint|device_?id|phone|mobile|email|id_?card|receiver|buyer_?(?:name|id)|delivery_?address/i;
        if (Array.isArray(value)) return value.map(item => cleanPayload(item, depth + 1));
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
            .filter(([key]) => !privateKey.test(key)).map(([key, item]) => [key, cleanPayload(item, depth + 1)]));
        if (typeof value !== 'string') return value;
        if (/^\s*[[{]/.test(value)) {
            try { return JSON.stringify(cleanPayload(JSON.parse(value), depth + 1)); } catch {}
        }
        return value.replace(/\b(?:https?|wss?):\/\/[^\s"<>]+/gi, '[URL]')
            .replace(/\b(?:Bearer\s+[^\s]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, '[已隐藏]');
    }

    function parseJson(text) {
        return JSON.parse(text, (_key, value, context) => {
            const original = context?.source;
            return typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)
                && /^-?\d+$/.test(original ?? '') ? original : value;
        });
    }

    function normalizeShop(value) {
        const rawId = value?.account_id ?? value?.id;
        const id = typeof rawId === 'string' || Number.isSafeInteger(rawId) ? String(rawId) : '';
        const rawName = value?.account_name ?? value?.name;
        const name = typeof rawName === 'string' ? rawName.trim() : '';
        if (/^[1-9]\d{0,29}$/.test(id) && name && name.length <= 120 && !/[\x00-\x1F\x7F]/.test(name)) return { id, name };
    }

    function productEndpoint(path, getParam, routes) {
        if (!Object.hasOwn(routes, path)) return false;
        const rule = routes[path];
        return !rule || getParam(rule[0]) === rule[1];
    }

    function filterQuery(params, productPagePath) {
        const keys = [...new Set(params.keys())].filter(key => /^[a-z_][a-z_\d.-]{0,63}$/i.test(key)
            && !/cookie|auth|password|credential|secret|session|token|signature|nonce|csrf|xsrf|captcha|bogus|verifyfp|fingerprint|^sign$/i.test(key));
        const query = {};
        for (const key of ['date_type', 'begin_date', 'end_date', 'operate_type', 'index_name', 'index_selected']) {
            const value = params.get(key);
            const limit = key === 'index_selected' ? 4096 : 128;
            if (value && value.length <= limit && /^[a-z0-9_,:.\[\]" /-]+$/i.test(value)) query[key] = value;
        }
        const activity = params.get('activity_id');
        if (/^\d{1,32}$/.test(activity ?? '')) query.activity_id = activity;
        if (productPagePath) {
            const code = /^\d{1,10}$/;
            const flag = /^(?:true|false|0|1)$/;
            const decimal = /^-?\d{1,24}(?:\.\d{1,12})?$/;
            const categories = /^[\d,\[\]" ]{1,512}$/;
            const productFilters = {
                page_no: code, page_size: code, sale_type: code, product_tab: code, content_type: code,
                sort_field: /^[a-z][a-z0-9_]{0,63}$/i, cate_ids: categories, cate_ids_original: categories,
                is_asc: flag, is_activity: flag, only_abnormal: flag, only_drop_gmv: flag, only_drop_product_show: flag,
                use_customize_gmv: flag, use_customize_product_show: flag, new_version: flag,
                abnormal_threshold_gmv: decimal, abnormal_threshold_product_show: decimal,
                data_type: /^shop_product_list$/, scene_identity: /^shop_product_list_index_with_ad$/,
            };
            for (const [key, pattern] of Object.entries(productFilters)) {
                const value = params.get(key);
                if (value && pattern.test(value)) query[key] = value;
            }
            const path = params.get('path');
            if (path === productPagePath || path === productPagePath + '/') query.path = path;
        }
        const id = params.get('shop_id');
        return { queryKeys: keys.slice(0, 50), query, shopId: /^[1-9]\d{0,29}$/.test(id ?? '') ? id : '' };
    }

    function install(target, publish, active, snapshot, clean, parse, normalize, filters, matchProductEndpoint, options) {
        const wrapped = new WeakSet();
        const promises = new WeakSet();
        const responses = new WeakSet();
        const xhrState = new WeakMap();
        const encoder = new TextEncoder();

        function onProductPage() {
            return target.top.location.pathname.replace(/\/$/, '') === options.productPage;
        }

        function requestFor(input, method) {
            try {
                const url = new URL(input?.url || input, target.location.href);
                if (url.origin !== options.compass || String(method).toUpperCase() !== 'GET') return;
                if (url.pathname === options.accountPath) return { url, kind: 'identity' };
                if (url.pathname === options.corePath) return { url, kind: 'business' };
                if (onProductPage() && matchProductEndpoint(url.pathname, key => url.searchParams.get(key), options.productRoutes)) {
                    return { url, kind: 'product' };
                }
            } catch {}
        }

        function report(request, started, data, transport, status) {
            if (!active() || (request.kind === 'product' && !onProductPage())) return;
            const ended = snapshot(target);
            const sameName = started.name && started.name === ended.name;
            if (started.epoch !== ended.epoch && (request.kind === 'identity' || !sameName)) return;
            if (request.kind !== 'identity' && started.name && ended.name && !sameName) return;
            if (request.kind === 'identity') {
                const shop = normalize(data?.data);
                if (shop && status >= 200 && status < 300) publish({ shop, started });
            } else {
                const { query, queryKeys, shopId } = filters(request.url.searchParams, request.kind === 'product' && options.productPage);
                publish({ started, ended, shopId, event: {
                    transport, method: 'GET', host: request.url.hostname,
                    path: request.url.pathname, status, query, queryKeys, data: clean(data),
                } });
            }
        }

        function oversized(request, started) {
            if (request.kind !== 'identity') publish({ oversized: true, started });
        }

        async function fetchJson(response, request, started) {
            const type = response.headers.get('content-type');
            if (type && !/\b(?:json|text\/plain)\b/i.test(type)) return;
            if (Number(response.headers.get('content-length')) > options.maxResponse) return oversized(request, started);
            const reader = response.clone().body?.getReader();
            if (!reader) return;
            const decoder = new TextDecoder();
            let size = 0;
            let text = '';
            try {
                for (;;) {
                    const { value, done } = await reader.read();
                    if (done) return parse(text + decoder.decode());
                    size += value.byteLength;
                    if (size > options.maxResponse) {
                        void reader.cancel().catch(() => {});
                        return oversized(request, started);
                    }
                    text += decoder.decode(value, { stream: true });
                }
            } finally {
                reader.releaseLock();
            }
        }

        function wrap(owner, key, makeWrapper) {
            const original = owner?.[key];
            if (typeof original !== 'function' || wrapped.has(original)) return;
            const replacement = makeWrapper(original);
            try { owner[key] = replacement; wrapped.add(replacement); } catch {}
        }

        function attach() {
            if (!active()) return;
            wrap(target, 'fetch', native => function (...args) {
                const [input, init] = args;
                const method = init?.method || input?.method || 'GET';
                const initial = active() ? requestFor(input, method) : null;
                const started = initial && snapshot(target);
                const promise = native.apply(this, args);
                if (!started || promises.has(promise)) return promise;
                promises.add(promise);
                void promise.then(async response => {
                    if (!active() || responses.has(response)) return;
                    responses.add(response);
                    const request = response.url ? requestFor(response.url, method) : initial;
                    if (request?.url.pathname !== initial.url.pathname) return;
                    const data = await fetchJson(response, request, started);
                    if (data !== undefined) report(request, started, data, 'fetch', response.status);
                }).catch(() => {});
                return promise;
            });
            const prototype = target.XMLHttpRequest?.prototype;
            wrap(prototype, 'open', native => function (method, url, ...args) {
                const result = native.call(this, method, url, ...args);
                xhrState.get(this)?.detach();
                const request = active() ? requestFor(url, method) : null;
                if (!request) return result;
                const xhr = this;
                const types = ['readystatechange', 'load', 'loadend'];
                const state = { kind: request.kind, started: null, detach() {
                    for (const type of types) xhr.removeEventListener(type, complete, true);
                    xhrState.delete(xhr);
                } };
                function complete() {
                    if (xhr.readyState !== 4 || !state.started) return;
                    state.detach();
                    if (!active()) return;
                    const final = xhr.responseURL ? requestFor(xhr.responseURL, method) : request;
                    if (final?.url.pathname !== request.url.pathname) return;
                    try {
                        const text = xhr.responseType === 'json' ? JSON.stringify(xhr.response) : xhr.responseText;
                        if (encoder.encode(text).length > options.maxResponse) return oversized(final, state.started);
                        report(final, state.started, parse(text), 'xhr', xhr.status);
                    } catch {}
                }
                xhrState.set(xhr, state);
                for (const type of types) xhr.addEventListener(type, complete, true);
                return result;
            });
            wrap(prototype, 'send', native => function (...args) {
                const state = xhrState.get(this);
                if (state && active() && (state.kind !== 'product' || onProductPage())) state.started ??= snapshot(target);
                try { return native.apply(this, args); }
                catch (error) { state?.detach(); throw error; }
            });
        }
        attach();
        target.setInterval(attach, 500);
        target.document.addEventListener('DOMContentLoaded', attach, { once: true });
    }

    if (!scoped(page)) return;
    const top = page.top === page;
    const jobs = [];
    const summaries = new Map();
    const coreSnapshots = new Map();
    const hasCache = typeof GM_setValue === 'function' && typeof GM_getValue === 'function'
        && typeof GM_listValues === 'function' && typeof GM_deleteValue === 'function';
    let tentative = [];
    let shop;
    let identity;
    let carriedContext;
    let didSwitch = false;
    let enabled = true;
    let autoSync = true;
    let manualDrain = false;
    let sending = false;
    let submittingSummary = false;
    let batchLimit = 30;
    let retryAt = 0;
    let queuedBytes = 0;
    let tentativeBytes = 0;
    let uploaded = 0;
    let dropped = 0;
    let range = '';
    let customDates;
    let campaign;
    let restoreRange = false;
    let restoringRange = false;
    let selectingRange = false;
    let independentRange = '';
    let rangeChoice = 0;
    let task;
    let productSnapshot;
    let schedule;
    let running = false;
    let cycle = 0;
    let panel;
    let nextIdentityCheck = 0;
    let checkingIdentity = false;
    let lastToast;
    let updateToastPosition;

    function preference(key, fallback) {
        try { return typeof GM_getValue === 'function' ? GM_getValue(key, fallback) : fallback; }
        catch { return fallback; }
    }

    function remember(key, value) {
        try {
            if (typeof GM_setValue !== 'function') return false;
            GM_setValue(key, value);
            return true;
        } catch { return false; }
    }

    function notify(message, tone = 'info', action) {
        if (!panel || (!action && lastToast?.message === message && Date.now() - lastToast.at < 8000)) return;
        lastToast = { message, at: Date.now() };
        const bubble = doc.createElement('div');
        bubble.className = `toast ${tone}`;
        const text = doc.createElement('span');
        text.textContent = message;
        bubble.append(text);
        let timeout;
        const remove = () => {
            clearTimeout(timeout);
            bubble.remove();
            updateToastPosition?.();
        };
        if (action) {
            const accept = doc.createElement('button');
            accept.type = 'button';
            accept.textContent = '确认清除';
            accept.addEventListener('click', () => { remove(); action(); });
            bubble.append(accept);
        }
        const dismiss = doc.createElement('button');
        dismiss.type = 'button';
        dismiss.className = 'toast-close';
        dismiss.setAttribute('aria-label', '关闭提示');
        dismiss.textContent = '×';
        dismiss.addEventListener('click', remove);
        bubble.append(dismiss);
        panel.toasts.append(bubble);
        while (panel.toasts.childElementCount > 3) panel.toasts.firstElementChild.remove();
        if (!action) timeout = setTimeout(remove, tone === 'error' ? 10000 : 5000);
        updateToastPosition?.();
    }

    function clearTentative() {
        tentative = [];
        tentativeBytes = 0;
    }

    function transition(newName = '') {
        const { epoch, name } = context(page);
        // The header may render the new store before its identity response is observed.
        carriedContext = newName && name === newName && shop?.name !== newName ? { epoch, name } : undefined;
        didSwitch = true;
        shop = undefined;
        identity = undefined;
        productSnapshot = undefined;
        dropped += tentative.length;
        clearTentative();
        doc.documentElement?.setAttribute('data-compass-collection-epoch', crypto.randomUUID());
    }

    function matching(account, target) {
        return account?.name === target.name && (!target.id || account.id === target.id);
    }

    function currentEvidence(stamp) {
        if (!stamp) return false;
        const current = context(page);
        return stamp.epoch === current.epoch
            || (stamp.epoch === carriedContext?.epoch && stamp.name === carriedContext.name && stamp.name === current.name);
    }

    function currentShop() {
        const { name } = context(page);
        if (shop && shop.name !== name && name) {
            const candidate = identity;
            transition(name);
            identity = candidate;
        }
        const target = task?.targets[task.index];
        if (identity?.name === name && (!target || !task.navigation || matching(identity, target))) shop = identity;
        return shop?.name === name ? shop : undefined;
    }

    function confirmIdentity() {
        if (checkingIdentity || currentShop() || !context(page).name || Date.now() < nextIdentityCheck
            || typeof page.fetch !== 'function') return;
        checkingIdentity = true;
        nextIdentityCheck = Date.now() + 5000;
        // The same-origin account-info call establishes identity without sending session material to localhost.
        void page.fetch(accountPath, { cache: 'no-store', credentials: 'same-origin' })
            .catch(() => {}).finally(() => { checkingIdentity = false; });
    }

    function post(path, body) {
        const url = local + path;
        return new Promise((resolve, reject) => {
            const done = response => {
                if (response?.status >= 200 && response.status < 300 && (!response.finalUrl || response.finalUrl === url)) resolve(response);
                else reject(response);
            };
            try {
                GM_xmlhttpRequest({
                    method: 'POST', url, headers: { 'Content-Type': 'application/json', 'X-Compass-Collector': '1' },
                    anonymous: true, redirect: 'error', timeout: 5000, data: body, onload: done,
                    onerror: () => done(), ontimeout: () => done(), onabort: () => done(),
                });
            } catch { reject(); }
        });
    }

    function restoreCache() {
        if (!hasCache) return;
        try {
            const keys = new Set(GM_listValues());
            discardMissing(keys);
            const known = new Set(jobs.map(entry => entry.key));
            for (const key of keys) {
                if (key.startsWith(summaryPrefix) && !summaries.has(key)) {
                    const report = preference(key, null);
                    if (report?.id === key.slice(summaryPrefix.length) && uuid.test(report.id)
                        && typeof report.range === 'string' && completeShopCaptures(report.captures)
                        && (report.products === undefined || completeShopCaptures(report.products))) {
                        summaries.set(key, { report, saved: true, retryAt: 0 });
                    }
                }
                if (!key.startsWith(cachePrefix) || known.has(key)) continue;
                try {
                    const cached = GM_getValue(key);
                    const owner = normalizeShop(cached?.shop);
                    const event = JSON.parse(cached?.json);
                    if (!owner || event.id !== key.slice(cachePrefix.length)
                        || (event.path !== corePath && !productEndpoint(event.path, field => event.query?.[field], productRoutes))
                        || event.method !== 'GET' || event.host !== new URL(compass).hostname) continue;
                    const bytes = encoder.encode(cached.json).length + 1;
                    if (bytes > maxBody - 4096) continue;
                    jobs.push({ shop: owner, json: cached.json, bytes, key, saved: true });
                    queuedBytes += bytes;
                } catch {}
            }
        } catch { notify('暂时无法读取待同步缓存', 'error'); }
    }

    function discardMissing(keys) {
        for (let index = jobs.length - 1; index >= 0; index--) {
            const entry = jobs[index];
            if (entry.saved && !keys.has(entry.key)) {
                queuedBytes -= entry.bytes;
                jobs.splice(index, 1);
            }
        }
    }

    function removeCached(entry) {
        if (entry.saved && hasCache) GM_deleteValue(entry.key);
    }

    function removeQueued(count, size) {
        const removed = jobs.splice(0, count);
        queuedBytes -= size;
        try { removed.forEach(removeCached); }
        catch { notify('已处理的回包未能从缓存移除，下次同步会按原编号去重', 'error'); }
    }

    function completeShopCaptures(captures) {
        return Array.isArray(captures) && captures.length === 3
            && captures.every(capture => /^\d{1,32}$/.test(capture?.shopId) && uuid.test(capture?.eventId))
            && new Set(captures.map(capture => capture.shopId)).size === 3;
    }

    function queueSummary(job) {
        if (!uuid.test(job.id) || !completeShopCaptures(job.captures)
            || (job.products !== undefined && !completeShopCaptures(job.products))) {
            notify('未能确认三家不同店铺的汇总回包，请重新采集', 'warning');
            return;
        }
        const report = { id: job.id, range: ranges[job.range], captures: job.captures };
        if (job.products) report.products = job.products;
        const key = summaryPrefix + report.id;
        const saved = hasCache && remember(key, report);
        summaries.set(key, { report, saved, retryAt: 0 });
        if (hasCache && !saved) notify('钉钉汇总未能写入缓存，请保留此页面直至提交', 'warning');
        void submitSummary();
    }

    function waitingForCaptures(report) {
        return [...report.captures, ...(report.products ?? [])]
            .some(({ eventId }) => jobs.some(entry => entry.key === cachePrefix + eventId));
    }

    async function submitSummary() {
        if (submittingSummary) return;
        for (const [key, summary] of summaries) {
            if (summary.saved && !preference(key, null)) {
                summaries.delete(key);
                continue;
            }
            if (Date.now() < summary.retryAt || waitingForCaptures(summary.report)) continue;
            submittingSummary = true;
            try {
                await post('summary', JSON.stringify(summary.report));
                summaries.delete(key);
                try {
                    removeCached({ key, saved: summary.saved });
                    notify('三店经营汇总已提交钉钉发送队列', 'success');
                } catch { notify('钉钉汇总已提交，汇总缓存暂未移除', 'warning'); }
            } catch (error) {
                if (error?.status === 400 || error?.status === 422) {
                    try { removeCached({ key, saved: summary.saved }); }
                    catch { notify('钉钉汇总缓存暂未移除，可在更新脚本后重试', 'warning'); }
                    summaries.delete(key);
                    notify('本机总控拒绝了三店汇总，请重新采集（HTTP ' + error.status + '）', 'error');
                    return;
                }
                if (!summary.retryAt) {
                    if (error?.status === 409) notify('钉钉汇总等待三店回包归档，稍后重试', 'warning');
                    else notify('钉钉汇总未能提交，已保留待重试', 'error');
                }
                summary.retryAt = Date.now() + 10000;
            } finally {
                submittingSummary = false;
            }
            return;
        }
    }

    function clearCache() {
        if (sending || task || running) return;
        restoreCache();
        if (!jobs.length && !tentative.length) {
            notify('当前没有待同步缓存');
            return;
        }
        notify('将清除油猴的待同步回包缓存，数据库归档会保留。', 'warning', () => {
            if (sending || task || running) {
                notify('请在当前同步或采集结束后清除缓存', 'error');
                return;
            }
            restoreCache();
            try {
                for (const [key, summary] of summaries) {
                    if (!waitingForCaptures(summary.report)) continue;
                    removeCached({ key, saved: summary.saved });
                    summaries.delete(key);
                }
                jobs.forEach(removeCached);
            }
            catch {
                notify('缓存清除失败，可重试', 'error');
                return;
            }
            dropped += jobs.length + tentative.length;
            jobs.length = 0;
            queuedBytes = 0;
            retryAt = 0;
            clearTentative();
            renderPanel();
            notify('待同步缓存已清除', 'success');
        });
    }

    async function flush() {
        if ((!autoSync && !manualDrain) || sending || !jobs.length || Date.now() < retryAt) return;
        if (hasCache) {
            try { discardMissing(new Set(GM_listValues())); } catch {}
        }
        if (!jobs.length) {
            manualDrain = false;
            renderPanel();
            return;
        }
        const first = jobs[0];
        const entries = [];
        let size = 0;
        for (const entry of jobs) {
            if (entry.shop.id !== first.shop.id || entries.length === batchLimit || size + entry.bytes > maxBody - 4096) break;
            entries.push(entry.json);
            size += entry.bytes;
        }
        sending = true;
        try {
            const result = await post('events', '{"shop":' + JSON.stringify(first.shop) + ',"events":[' + entries.join(',') + ']}');
            let skipped = 0;
            try { skipped = JSON.parse(result.responseText).ignored ?? 0; } catch {}
            if (skipped && productSnapshot && jobs.slice(0, entries.length)
                .some(entry => entry.key === cachePrefix + productSnapshot.eventId)) {
                if (entries.length > 1) {
                    batchLimit = 1;
                    return;
                }
                productSnapshot = undefined;
            }
            dropped += skipped;
            uploaded += entries.length - skipped;
            removeQueued(entries.length, size);
            if (skipped) notify('本机总控忽略了 ' + skipped + ' 条回包', 'warning');
            batchLimit = 30;
            retryAt = 0;
        } catch (error) {
            const status = error?.status;
            if ((status === 400 || status === 413) && entries.length > 1) {
                batchLimit = 1;
            } else if (status === 400 || status === 413) {
                if (first.key === cachePrefix + productSnapshot?.eventId) productSnapshot = undefined;
                removeQueued(1, first.bytes);
                dropped++;
                notify('本机服务拒绝了一条采集回包（HTTP ' + status + '）', 'error');
            } else {
                retryAt = Date.now() + 1500;
                manualDrain = false;
                notify(autoSync ? '本机同步暂未成功，正在重试' : '同步未完成，待同步回包已保留', 'error');
            }
        } finally {
            sending = false;
            if (manualDrain && !jobs.length) {
                manualDrain = false;
                notify('待同步回包已处理完毕', 'success');
            }
            renderPanel();
            if (jobs.length && Date.now() >= retryAt) void flush();
            void submitSummary();
        }
    }

    function queue(entry, owner) {
        const { started, ended, shopId, event, json, bytes } = entry;
        if (!currentEvidence(started) || !currentEvidence(ended) || (started.name && started.name !== owner.name)
            || (ended.name && ended.name !== owner.name) || (shopId && shopId !== owner.id) || (didSwitch && !started.name)) {
            dropped++;
            return;
        }
        const overview = event.path === corePath;
        const period = overview ? parsePeriod(event.query) : undefined;
        const chosenPeriod = overview && (task?.period ?? (!selectingRange && independentRange ? resolvePeriod(independentRange) : undefined));
        if (chosenPeriod && periodKey(period) !== periodKey(chosenPeriod)) return;
        if (queuedBytes + bytes > maxPending) {
            dropped++;
            notify('待同步区已满，请先同步或清除缓存', 'error');
            return;
        }
        const key = cachePrefix + event.id;
        const saved = hasCache && remember(key, { shop: owner, json });
        if (!saved && !autoSync) notify('暂时无法写入待同步缓存，请先手动同步再切店', 'error');
        jobs.push({ shop: owner, json, bytes, key, saved });
        queuedBytes += bytes;
        const status = event.data?.st;
        const successful = event.status >= 200 && event.status < 300 && (status === undefined || status === 0 || status === '0');
        const pageResult = event.data?.page_result;
        if (task?.phase === 'products' && event.path === productListPath && successful
            && Array.isArray(event.data?.data) && pageResult && typeof pageResult === 'object' && !Array.isArray(pageResult)) {
            productSnapshot = { shopId: owner.id, eventId: event.id };
        }
        const metrics = overview && event.data?.data?.module_data?.homepage_core_index?.compass_general_multi_index_card_value?.data?.[0];
        const allSales = !event.query?.operate_type || event.query.operate_type === '0';
        if (successful && metrics && (!task || allSales)) {
            const count = expectedMetrics.filter(name => Object.hasOwn(metrics, name)).length;
            if (period) {
                if (period.date_type === promotionDateType && period.activity_id && !task && !selectingRange) {
                    campaign = { period, sampledOn: calendarDate() };
                    remember(campaignRangeKey, campaign);
                }
                if (period.date_type === customDateType && !task && !selectingRange
                    && overviewRange('custom')?.getAttribute('aria-selected') === 'true') {
                    customDates = { start: inputDate(period.begin_date), end: inputDate(period.end_date) };
                    remember(customRangeKey, customDates);
                }
                const snapshotKey = `${owner.id}:${periodKey(period)}`;
                const previous = coreSnapshots.get(snapshotKey);
                const best = task && previous?.count > count ? previous : { count, eventId: event.id };
                coreSnapshots.set(snapshotKey, { ...best, at: Date.now() });
            }
        }
        void flush();
    }

    function drainTentative(owner) {
        if (!owner || !tentative.length) return;
        for (const entry of tentative) queue(entry, owner);
        clearTentative();
    }

    function accept(message) {
        if (!scoped(page) || !currentEvidence(message?.started)) return;
        if (message.oversized) {
            dropped++;
            notify('采集回包过大，无法缓存', 'error');
        }
        const incoming = normalizeShop(message.shop);
        if (incoming) {
            if (shop && shop.id !== incoming.id) transition(incoming.name);
            identity = incoming;
        }
        const owner = currentShop();
        drainTentative(owner);
        const input = message.event;
        if (enabled && input?.host === 'compass.jinritemai.com' && Object.hasOwn(input, 'data')
            && (input.path === corePath || (atProductList()
                && productEndpoint(input.path, key => input.query?.[key], productRoutes)))
            && message.ended && ['fetch', 'xhr'].includes(input.transport) && input.method === 'GET'
            && Number.isInteger(input.status) && input.status >= 100 && input.status <= 599) {
            const event = { ...input, id: crypto.randomUUID(), recordedAt: new Date().toISOString(), data: cleanPayload(input.data) };
            const json = JSON.stringify(event);
            const bytes = encoder.encode(json).length + 1;
            const entry = { started: message.started, ended: message.ended, shopId: message.shopId, event, json, bytes };
            const target = task?.navigation && task.targets[task.index];
            const steadyName = entry.started.name && entry.started.name === entry.ended.name
                && entry.started.name === context(page).name && (!target || entry.started.name === target.name);
            if (bytes > maxBody - 4096) dropped++;
            else if (owner) queue(entry, owner);
            else if ((!didSwitch || steadyName) && tentativeBytes + bytes <= maxPending) {
                tentative.push(entry);
                tentativeBytes += bytes;
            } else dropped++;
        }
        renderPanel();
    }

    function relay(message) {
        if (top) accept(message);
        else if (scoped(page)) page.top.postMessage({ topic: frameTopic, message }, compass);
    }
    page.addEventListener('message', event => {
        if (event.origin !== compass || !scoped(page)) return;
        const { topic, message } = event.data || {};
        if (topic === worldTopic && (event.source === page || event.source === window)) relay(message);
        else if (top && topic === frameTopic && event.source && event.source !== page) {
            try {
                if ((event.source.top === page || event.source.top === window) && scoped(event.source)) accept(message);
            } catch {}
        }
    }, true);

    function inject() {
        const parent = doc.head || doc.documentElement;
        if (!parent) return false;
        const script = doc.createElement('script');
        script.textContent = '(() => { const node = document.currentScript; (' + install.toString()
            + ')(window, message => window.postMessage({topic:' + JSON.stringify(worldTopic) + ', message}, '
            + JSON.stringify(compass) + '), () => (' + scoped.toString() + ')(window), '
            + [context, cleanPayload, parseJson, normalizeShop, filterQuery, productEndpoint].map(fn => fn.toString()).join(', ')
            + ', ' + JSON.stringify(hooks) + '); node.dataset.captureReady = "1"; })();';
        try { parent.appendChild(script); return script.dataset.captureReady === '1'; }
        finally { script.remove(); }
    }
    let installed = false;
    try { installed = inject(); } catch {}
    if (!installed) install(page, relay, () => scoped(page), context, cleanPayload, parseJson, normalizeShop, filterQuery, productEndpoint, hooks);
    if (!top) return;


    function readTask() {
        try {
            const job = JSON.parse(page.sessionStorage.getItem(jobKey));
            if (job?.targets?.length === 3 && Number.isInteger(job.index) && job.index >= 0
                && job.index < job.targets.length && job.expiresAt > Date.now()
                && Object.hasOwn(ranges, job.range) && Array.isArray(job.incomplete)) {
                if (job.products !== undefined && (!Array.isArray(job.products) || job.products.length !== job.index
                    || !['overview', 'products'].includes(job.phase) || !Array.isArray(job.captures)
                    || job.captures.length !== job.index + (job.phase === 'products' ? 1 : 0))) return;
                const period = parsePeriod(job.period) ?? (presetPeriods[job.range] && resolvePeriod(job.range));
                const expectedType = job.range === 'custom' ? customDateType
                    : job.range === 'promotion' ? promotionDateType : presetPeriods[job.range]?.dateType;
                if (period?.date_type === expectedType && Boolean(period.activity_id) === (job.range === 'promotion')) {
                    if (!job.index && !job.id) return { ...job, period, id: crypto.randomUUID(), captures: [] };
                    return { ...job, period };
                }
            }
        } catch {}
    }

    function saveTask(value) {
        task = value;
        try {
            if (value) page.sessionStorage.setItem(jobKey, JSON.stringify(value));
            else page.sessionStorage.removeItem(jobKey);
        } catch {
            if (value) {
                task = undefined;
                throw new Error('浏览器无法在切店后恢复此任务');
            }
        }
    }

    function readSchedule() {
        try {
            const value = JSON.parse(page.sessionStorage.getItem(scheduleKey));
            if (Number.isSafeInteger(value?.minutes) && value.minutes > 0
                && (value.nextAt === null || (Number.isSafeInteger(value.nextAt) && Number.isFinite(new Date(value.nextAt).getTime())))) {
                return value;
            }
        } catch {}
    }

    function saveSchedule(value) {
        try {
            page.sessionStorage.setItem(scheduleKey, JSON.stringify(value));
            schedule = value;
            return true;
        } catch {
            notify('浏览器暂时无法保存定时任务', 'error');
            return false;
        }
    }

    function visible(element) {
        return element?.getClientRects().length > 0;
    }

    async function waitFor(check, failure, timeout = 15000, run = cycle) {
        const deadline = Date.now() + timeout;
        while (Date.now() < deadline) {
            if (run !== cycle || !scoped(page)) throw new Error('采集任务已停止');
            const value = check();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 200));
        }
        if (failure) throw new Error(failure);
    }

    function overviewTabs() {
        for (const group of doc.querySelectorAll('[role="tablist"]')) {
            const tabs = [...group.querySelectorAll('[role="tab"]')].filter(visible);
            const labels = new Set(tabs.map(tab => tab.textContent.trim()));
            if (labels.has('实时') && labels.has('近1天')
                && (labels.has('自定义') || tabs.some(tab => tab.id?.endsWith('-tab-custom')))) return tabs;
        }
    }

    function nativeRange(tab) {
        const label = tab.textContent.trim();
        if (tab.id?.endsWith('-tab-promotion') || /狂欢季|大促/.test(label)) return 'promotion';
        if (tab.id?.endsWith('-tab-custom')) return 'custom';
        return Object.keys(ranges).find(value => ranges[value] === label);
    }

    function overviewRange(value) {
        return overviewTabs()?.find(tab => nativeRange(tab) === value);
    }

    function calendarDate(daysAgo = 0, now = Date.now()) {
        const date = new Date(now - daysAgo * dayMilliseconds);
        const fields = Object.fromEntries(shanghaiDate.formatToParts(date).map(({ type, value }) => [type, value]));
        return `${fields.year}-${fields.month}-${fields.day}`;
    }

    function isCalendarDate(value) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const date = new Date(`${value}T00:00:00Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }

    function requestDate(value) {
        return `${value.replaceAll('-', '/')} 00:00:00`;
    }

    function inputDate(value) {
        return value.slice(0, 10).replaceAll('/', '-');
    }

    function customDateError(dates) {
        if (!isCalendarDate(dates?.start) || !isCalendarDate(dates?.end)) return '请选择开始和结束日期';
        if (dates.start > dates.end) return '结束日期应在开始日期当天或之后';
        if (dates.end > calendarDate(1)) return '自定义结束日期最晚为昨天';
        if (Date.parse(dates.end) - Date.parse(dates.start) >= 31 * dayMilliseconds) return '自定义最多可选连续 31 天';
    }

    function parsePeriod(query) {
        if (!query) return;
        const { begin_date, end_date, date_type, activity_id = '' } = query;
        const validDate = value => typeof value === 'string' && /^\d{4}\/\d{2}\/\d{2} 00:00:00$/.test(value)
            && isCalendarDate(inputDate(value));
        if (!validDate(begin_date) || !validDate(end_date) || begin_date > end_date
            || !/^\d{1,3}$/.test(date_type ?? '') || !/^\d{0,32}$/.test(activity_id)) return;
        return { begin_date, end_date, date_type, activity_id };
    }

    function periodKey(period) {
        return period && `${period.date_type}:${period.begin_date}:${period.end_date}:${period.activity_id}`;
    }

    function resolvePeriod(value, dates = customDates) {
        const preset = presetPeriods[value];
        if (preset) {
            const now = Date.now();
            return {
                begin_date: requestDate(calendarDate(preset.from, now)), end_date: requestDate(calendarDate(preset.through, now)),
                date_type: preset.dateType, activity_id: '',
            };
        }
        if (value === 'promotion' && campaign?.sampledOn === calendarDate()) return campaign.period;
        if (value === 'custom' && !customDateError(dates)) {
            return { begin_date: requestDate(dates.start), end_date: requestDate(dates.end), date_type: customDateType, activity_id: '' };
        }
    }

    async function readCycle(period, owner, run) {
        const { epoch } = context(page);
        const key = `${owner.id}:${periodKey(period)}`;
        const before = coreSnapshots.get(key);
        const checkOwner = () => {
            if (run !== cycle || !scoped(page) || currentShop()?.id !== owner.id || context(page).epoch !== epoch) {
                throw new Error('店铺已切换，请重新选择采集周期');
            }
        };
        checkOwner();
        const query = new URLSearchParams({
            ...period, index_selected: expectedMetrics.join(','), operate_type: '0',
        });
        const response = await page.fetch(`${corePath}?${query}`, {
            method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
            signal: AbortSignal.timeout(10000),
        });
        checkOwner();
        if (!response.ok) throw new Error('罗盘经营概况请求返回 HTTP ' + response.status);
        // The installed Fetch observer saves and attributes this response just like a native one.
        return waitFor(() => {
            checkOwner();
            const current = coreSnapshots.get(key);
            return current !== before ? current : undefined;
        }, '罗盘未返回所选周期的有效经营指标', 10000, run);
    }

    async function applyRange(value, run = cycle, owner, selectedPeriod = resolvePeriod(value)) {
        if (value === 'promotion' && !selectedPeriod) throw new Error('请先在罗盘的经营概况中选择狂欢季活动');
        const key = owner && `${owner.id}:${periodKey(selectedPeriod)}`;
        const before = key && coreSnapshots.get(key);
        const tab = (value !== 'custom' && !selectedPeriod?.activity_id)
            ? await waitFor(() => overviewRange(value), null, owner ? 2600 : 8000, run) : undefined;
        const alreadySelected = tab?.getAttribute('aria-selected') === 'true';
        if (tab && !alreadySelected) tab.click();
        const selected = tab && (alreadySelected || await waitFor(
            () => overviewRange(value)?.getAttribute('aria-selected') === 'true', null, 1200, run,
        ));
        if (!owner) return { independent: !selected };
        if (!selectedPeriod) throw new Error('请选择有效的采集周期');
        if (selected) {
            const captured = await waitFor(() => {
                if (currentShop()?.id !== owner.id) throw new Error('店铺已切换，请重新选择采集周期');
                const current = coreSnapshots.get(key);
                return current?.count === expectedMetrics.length && (alreadySelected || current !== before);
            }, null, 1800, run);
            if (captured) return { independent: false, period: selectedPeriod };
        }
        await readCycle(selectedPeriod, owner, run);
        return { independent: !selected, period: selectedPeriod };
    }

    async function chooseRange(value, dates) {
        if (task || running || selectingRange || !enabled || !Object.hasOwn(ranges, value)) return;
        selectingRange = true;
        restoreRange = false;
        const choice = ++rangeChoice;
        renderPanel();
        try {
            const owner = await waitFor(currentShop, '未确认当前店铺，暂时无法采集经营概况', 15000);
            const selection = await applyRange(value, cycle, owner, resolvePeriod(value, dates));
            if (choice !== rangeChoice) return;
            range = value;
            independentRange = selection.independent ? value : '';
            remember(rangeKey, value);
            if (value === 'custom' && dates) {
                customDates = dates;
                remember(customRangeKey, dates);
            }
            const snapshot = coreSnapshots.get(`${owner.id}:${periodKey(selection.period)}`);
            const count = snapshot?.count ?? 0;
            notify(`已收到${ranges[value]}经营概况 ${count}/${expectedMetrics.length} 项`, count === expectedMetrics.length ? 'success' : 'warning');
            return true;
        } catch (error) {
            if (choice === rangeChoice) notify(error.message, 'error');
        } finally {
            selectingRange = false;
            renderPanel();
        }
    }

    function accountChoices() {
        return Array.from(doc.querySelectorAll(modal + ' ' + shopRow)).filter(visible).map(row => {
            const label = row.querySelector('[class*="introName__"]');
            const firstText = Array.from(label?.childNodes ?? []).find(node => node.nodeType === 3 && node.textContent.trim());
            const name = (firstText?.textContent ?? label?.textContent ?? '').trim();
            return { row, name };
        }).filter(item => item.name);
    }

    async function openAccounts(run) {
        if (!visible(doc.querySelector(modal))) {
            const trigger = await waitFor(() => {
                const item = doc.querySelector('#compass-shop-header [class*="userDropDown-"]');
                return visible(item) ? item : null;
            }, '未找到罗盘店铺菜单', 12000, run);
            trigger.dispatchEvent(new page.MouseEvent('mouseover', { bubbles: true }));
            trigger.dispatchEvent(new page.MouseEvent('mouseenter'));
            const command = await waitFor(() => Array.from(doc.querySelectorAll('[class*="switchAccount-"]'))
                .find(item => visible(item) && item.textContent.trim() === '切换数据视角'), '未找到「切换数据视角」入口', 6500, run);
            command.click();
        }
        return waitFor(() => {
            const rows = accountChoices();
            return rows.length ? rows : null;
        }, '未能读取罗盘可切换店铺', 15000, run);
    }

    function atOverview() {
        return /^\/shop\/?$/.test(page.location.pathname);
    }

    function atProductList() {
        return page.location.pathname.replace(/\/$/, '') === productPage;
    }

    function reloadOverview() {
        if (atOverview()) page.location.reload();
        else page.location.assign(compass + '/shop');
    }

    function readyForNavigation() {
        return !sending && (autoSync ? !jobs.length : jobs.every(entry => entry.saved));
    }

    async function captureOverview(job, account, run) {
        const snapshotKey = `${account.id}:${periodKey(job.period)}`;
        try {
            const selection = await applyRange(job.range, run, account, job.period);
            independentRange = selection.independent ? job.range : '';
        } catch (error) {
            if (run !== cycle || currentShop()?.id !== account.id || !coreSnapshots.has(snapshotKey)) throw error;
            notify(error.message, 'warning');
        }
        const capture = await waitFor(() => {
            const candidate = coreSnapshots.get(snapshotKey);
            if (!candidate || !readyForNavigation() || Date.now() - candidate.at < 1500) return;
            return candidate;
        }, account.name + ' 未收到所选时间的经营概况回包，或回包尚未保存', 35000, run);
        if (capture.count < expectedMetrics.length) {
            job.incomplete.push(`${account.name} ${capture.count}/${expectedMetrics.length}`);
            notify(account.name + ' 只回传 ' + capture.count + ' 项，请核对罗盘指标配置', 'warning');
        }
        job.captures?.push({ shopId: account.id, eventId: capture.eventId });
    }

    async function advanceTask() {
        if (running || !task) return;
        running = true;
        const run = cycle;
        const job = task;
        try {
            if (job.navigation && job.navigation !== documentId) {
                const target = job.targets[job.index];
                const productPhase = job.phase === 'products';
                notify('正在采集 ' + target.name + ' · ' + (productPhase ? '商品列表' : ranges[job.range]));
                const account = await waitFor(() => {
                    const active = currentShop();
                    return matching(active, target) ? active : null;
                }, '未确认切换后的店铺「' + target.name + '」', 35000, run);
                if (productPhase) {
                    if (!atProductList() || job.captures[job.index]?.shopId !== account.id) {
                        throw new Error('未能打开「' + target.name + '」的商品列表，请重新采集');
                    }
                    const capture = await waitFor(() => {
                        if (!atProductList() || currentShop()?.id !== account.id) throw new Error('商品列表页或店铺已切换，请重新采集');
                        return productSnapshot?.shopId === account.id && readyForNavigation() ? productSnapshot : undefined;
                    }, target.name + ' 未收到有效的商品列表回包，或回包尚未保存', 35000, run);
                    job.products.push(capture);
                    job.phase = 'overview';
                } else {
                    if (!atOverview()) {
                        reloadOverview();
                        return;
                    }
                    await captureOverview(job, account, run);
                    if (job.products) {
                        target.id = account.id;
                        job.phase = 'products';
                        job.navigation = documentId;
                        saveTask(job);
                        page.location.assign(compass + productPage);
                        return;
                    }
                }
                job.index++;
                job.navigation = '';
                if (job.index === job.targets.length) {
                    queueSummary(job);
                    saveTask();
                    if (job.incomplete.length) {
                        notify('采集结束。指标未齐：' + job.incomplete.join('、'), 'warning');
                    } else {
                        const scope = job.products ? '经营概况和商品列表' : '经营概况';
                        notify(`三家店铺的${scope}${autoSync ? '已同步到后台' : '已缓存，可手动同步'}`, 'success');
                    }
                    return;
                }
                saveTask(job);
            }

            const target = job.targets[job.index];
            notify('正在准备 ' + target.name);
            const active = await waitFor(currentShop, '未确认罗盘当前店铺', 20000, run);
            await waitFor(readyForNavigation, '待同步回包尚未保存，请先同步再切店', 20000, run);
            if (!matching(active, target)) {
                const rows = await openAccounts(run);
                const matches = rows.filter(item => item.name === target.name);
                if (matches.length !== 1) throw new Error('未找到唯一可切换店铺「' + target.name + '」');
                await waitFor(readyForNavigation, '待同步回包尚未保存，请先同步再切店', 20000, run);
                job.navigation = documentId;
                saveTask(job);
                transition();
                notify('正在切换到 ' + target.name);
                matches[0].row.click();
                // A full reload resumes the task. Same-document switches reload after identity confirmation.
                await waitFor(() => matching(currentShop(), target), '等待罗盘切换「' + target.name + '」超时', 35000, run);
            } else {
                job.navigation = documentId;
                saveTask(job);
            }
            reloadOverview();
        } catch (error) {
            if (run === cycle) {
                saveTask();
                notify(error.message, 'error');
            }
        } finally {
            running = false;
            renderPanel();
        }
    }

    async function startTask() {
        if (running || task || selectingRange) return;
        const period = resolvePeriod(range);
        if (!period) {
            notify(range === 'promotion' ? '请先在罗盘的经营概况中选择狂欢季活动' : '请先选择采集周期', 'warning');
            return;
        }
        running = true;
        enabled = true;
        const run = ++cycle;
        notify('正在读取罗盘可切换店铺');
        renderPanel();
        try {
            const current = await waitFor(currentShop, '未确认罗盘当前店铺', 20000, run);
            const rows = await openAccounts(run);
            const choices = rows.map(({ name }) => ({ name })).filter(item => item.name !== current.name);
            const targets = [current, ...choices];
            if (targets.length !== 3 || new Set(targets.map(item => item.name)).size !== 3) {
                throw new Error('请确认罗盘切换列表包含三家不同的已授权店铺');
            }
            saveTask({
                id: crypto.randomUUID(), targets, index: 0, navigation: '', range, period,
                phase: 'overview', incomplete: [], captures: [], products: [], expiresAt: Date.now() + 10 * minuteMilliseconds,
            });
        } catch (error) {
            if (run === cycle) notify(error.message, 'error');
        } finally {
            running = false;
            renderPanel();
        }
        if (task) void advanceTask();
    }

    function runScheduledTask() {
        const now = Date.now();
        if (!schedule?.nextAt || schedule.nextAt > now || !enabled || task || running || selectingRange || restoringRange
            || panel?.customForm.hidden === false || (!atOverview() && !atProductList()) || !currentShop()) return;
        if (saveSchedule({ minutes: schedule.minutes, nextAt: now + schedule.minutes * minuteMilliseconds })) void startTask();
    }

    function renderPanel() {
        if (!panel) return;
        const owner = currentShop();
        panel.name.textContent = owner?.name ?? '等待确认店铺';
        const awaiting = tentative.length ? ' · 待确认 ' + tentative.length : '';
        panel.tally.textContent = '本页已同步 ' + uploaded + ' · 待同步 ' + jobs.length + awaiting + ' · 未上报 ' + dropped;
        const nativeTab = atOverview() && !restoreRange && !independentRange && overviewTabs()?.find(tab => tab.getAttribute('aria-selected') === 'true');
        const actualRange = nativeTab && nativeRange(nativeTab);
        if (!task && !running && !selectingRange && actualRange && actualRange !== range) {
            range = actualRange;
            remember(rangeKey, range);
        }
        const shownRange = task?.range ?? (independentRange || (nativeTab ? actualRange : range));
        const period = task?.period ?? resolvePeriod(shownRange);
        const snapshot = coreSnapshots.get(`${owner?.id}:${periodKey(period)}`);
        panel.coverage.textContent = snapshot ? `指标 ${snapshot.count}/${expectedMetrics.length}` : '';
        panel.coverage.hidden = !snapshot;
        panel.periodDates.hidden = !period || shownRange !== 'custom';
        panel.periodDates.textContent = period && shownRange === 'custom' ? `${inputDate(period.begin_date)} 至 ${inputDate(period.end_date)}` : '';
        panel.mode.value = autoSync ? 'auto' : 'manual';
        panel.mode.disabled = Boolean(task || running) || sending || !hasCache;
        panel.sync.disabled = sending;
        panel.clear.disabled = Boolean(task || running) || sending;
        for (const item of panel.ranges) {
            item.setAttribute('aria-pressed', String(item.dataset.range === shownRange));
            item.disabled = Boolean(task || running) || selectingRange || !enabled;
        }
        const editingDates = !panel.customForm.hidden;
        for (const control of panel.customForm.elements) control.disabled = Boolean(task || running) || selectingRange;
        panel.listen.textContent = enabled ? '暂停监听' : '开始监听';
        panel.listen.disabled = Boolean(task || running) || selectingRange;
        panel.start.disabled = Boolean(task || running) || selectingRange || editingDates;
        panel.scheduleApply.textContent = schedule?.nextAt ? '更新间隔' : '启用定时';
        panel.schedulePause.disabled = !schedule?.nextAt;
        let scheduleStatus = '定时任务未启用';
        if (schedule?.nextAt) {
            if (!enabled) scheduleStatus = '监听恢复后继续定时采集';
            else if (schedule.nextAt > Date.now()) scheduleStatus = `下次采集 ${scheduleTime.format(schedule.nextAt)}`;
            else scheduleStatus = task || running ? '本轮结束后继续定时采集' : '等待启动本轮定时采集';
        }
        if (panel.scheduleStatus.textContent !== scheduleStatus) panel.scheduleStatus.textContent = scheduleStatus;
        panel.stop.hidden = !task && !running;
        panel.progress.hidden = !task;
        panel.progress.value = task?.index ?? 0;
        panel.step.textContent = task ? `${task.index + 1} / 3 · ${task.phase === 'products' ? '商品列表' : '经营概况'}` : '';
    }

    function mountPanel() {
        if (!doc.body || panel?.host.isConnected || typeof doc.createElement !== 'function') return;
        const host = doc.createElement('div');
        host.id = 'compass-operation-collector';
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = `
            <style>
                :host{all:initial;position:fixed;top:68px;right:20px;z-index:2147483646;display:block;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d1d1f}
                :host([hidden]),[hidden]{display:none!important}
                *{box-sizing:border-box}
                button,a{font:inherit}
                button{cursor:pointer;min-height:34px;color:#1d1d1f;border:1px solid #d8dce3;border-radius:11px;padding:6px 12px;background:#fff}
                button:disabled{cursor:default;opacity:.5}
                :focus-visible{outline:2px solid #005ec7;outline-offset:2px}
                a{color:#064fa3}
                .primary,.toggle{background:linear-gradient(180deg,#006ace,#005bbb);color:#fff;border-color:#005bbb;box-shadow:0 5px 15px rgba(0,104,212,.22);font-weight:600}
                .toggle{border-radius:999px;cursor:grab;touch-action:none;user-select:none;min-height:36px}
                .wrap{width:min(400px,calc(100vw - 16px));max-height:calc(100dvh - 16px);overflow:auto;border:1px solid #d7dde5;border-radius:22px;background:#f8faff;box-shadow:0 20px 55px rgba(15,23,42,.18)}
                @supports(backdrop-filter:blur(18px)){.wrap{background:rgba(248,250,255,.95);backdrop-filter:blur(22px) saturate(140%)}}
                header{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:#f8faff;border-bottom:1px solid #e1e6ee;cursor:grab;touch-action:none;user-select:none}
                header button{width:32px;min-height:32px;padding:0;border-radius:999px;background:#edf1f7}
                .title{display:flex;align-items:center;gap:8px;font-size:15px}
                .dot{width:8px;height:8px;border-radius:50%;background:#15803d;box-shadow:0 0 0 3px rgba(22,163,74,.16)}
                main{padding:14px;display:grid;gap:10px}
                p{margin:0;overflow-wrap:anywhere}
                .card{display:grid;gap:5px;padding:10px 12px;border:1px solid #dfe5ee;border-radius:14px;background:#fff}
                .meta{color:#48566b;font-variant-numeric:tabular-nums}
                .actions{display:flex;gap:8px;flex-wrap:wrap}
                .progress{display:flex;align-items:center;gap:8px}
                progress{flex:auto;min-width:0;accent-color:#006ace}
                #stop{color:#9b1c1c}
                .settings{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:#48566b}
                select,#schedule-minutes{font:inherit;min-height:34px;padding:5px 7px;color:#1d1d1f;border:1px solid #d8dce3;border-radius:11px;background:#fff}
                #schedule-minutes{width:5rem}
                .ranges{display:flex;gap:6px;flex-wrap:wrap}
                .ranges button[aria-pressed="true"]{background:#e8f1ff;border-color:#8eb6ee;color:#084b9f;font-weight:600}
                .custom-dates{display:flex;flex-wrap:wrap;gap:8px;padding:10px;border:1px solid #dfe5ee;border-radius:12px;background:#fff}
                .custom-dates label{display:grid;flex:1 0 8.5rem;gap:4px;color:#48566b}
                .custom-dates input{min-height:34px;width:100%;padding:5px 7px;font:inherit;color:#1d1d1f;border:1px solid #d8dce3;border-radius:8px;background:#fff}
                .custom-dates .actions{width:100%}
                .toasts{position:absolute;right:0;width:min(320px,calc(100vw - 16px));display:grid;gap:6px;pointer-events:none}
                .toast{display:flex;align-items:center;gap:8px;padding:8px 10px;color:#183657;background:#f6faff;border:1px solid #a9c9f0;border-radius:14px;box-shadow:0 8px 22px #213b6240;pointer-events:auto}
                .toast span{flex:1;overflow-wrap:anywhere}
                .toast.success{background:#effcf3;border-color:#9ad4ac;color:#166534}
                .toast.error{background:#fff4f4;border-color:#e8a7a7;color:#911f20}
                .toast.warning{background:#fffae8;border-color:#e7c67f;color:#72500d}
                .toast-close{min-height:28px;min-width:28px;padding:0;border-color:transparent;background:transparent}
                footer{padding:0 14px 12px}
                @media(forced-colors:active){.wrap,header,button{border:1px solid ButtonText}}
            </style>
            <button class="toggle" type="button" id="toggle" aria-expanded="false" aria-controls="panel">罗盘经营采集</button>
            <section class="wrap" id="panel" aria-labelledby="panel-title" hidden>
                <header id="handle">
                    <strong class="title" id="panel-title"><span class="dot" aria-hidden="true"></span>罗盘经营采集</strong>
                    <button type="button" id="close" aria-label="收起面板">×</button>
                </header>
                <main>
                    <div class="card">
                        <strong id="name"></strong>
                        <p class="meta" id="tally"></p>
                        <p class="meta" id="coverage" hidden></p>
                        <p class="meta" id="period-dates" hidden></p>
                        <div class="progress"><progress id="progress" max="3" aria-label="店铺采集进度"></progress><span id="step"></span></div>
                    </div>
                    <div class="ranges" role="group" aria-label="采集周期">
                        <button type="button" data-range="1" aria-pressed="false">实时</button>
                        <button type="button" data-range="20" aria-pressed="false">近1天</button>
                        <button type="button" data-range="week" aria-pressed="false">近7天</button>
                        <button type="button" data-range="month" aria-pressed="false">近30天</button>
                        <button type="button" data-range="promotion" aria-pressed="false">狂欢季</button>
                        <button type="button" data-range="custom" aria-pressed="false" aria-expanded="false" aria-controls="custom-dates">自定义</button>
                    </div>
                    <form class="custom-dates" id="custom-dates" hidden>
                        <label>开始日期 <input id="custom-start" type="date" required></label>
                        <label>结束日期 <input id="custom-end" type="date" required></label>
                        <div class="actions">
                            <button class="primary" type="submit">应用日期</button>
                            <button type="button" id="custom-cancel">取消</button>
                        </div>
                    </form>
                    <div class="settings">
                        <label for="mode">同步模式</label>
                        <select id="mode"><option value="auto">自动同步</option><option value="manual">手动同步</option></select>
                        <button type="button" id="sync">立即同步</button>
                        <button type="button" id="clear">清除缓存</button>
                    </div>
                    <div class="actions">
                        <button class="primary" type="button" id="start">一键采集三店</button>
                        <button type="button" id="listen">暂停监听</button>
                        <button type="button" id="stop" hidden>停止任务</button>
                    </div>
                    <div class="card">
                        <form class="settings" id="schedule-form" aria-label="定时采集">
                            <label for="schedule-minutes">间隔（分钟）</label>
                            <input id="schedule-minutes" type="number" min="1" step="1" inputmode="numeric" required>
                            <button type="submit" id="schedule-apply">启用定时</button>
                            <button type="button" id="schedule-pause" disabled>暂停定时</button>
                        </form>
                        <p class="meta" id="schedule-status" role="status"></p>
                    </div>
                </main>
                <footer><a href="http://127.0.0.1:28889/" target="_blank" rel="noopener noreferrer">打开本机总控</a></footer>
            </section>
            <div class="toasts" id="toasts" role="status" aria-label="采集提示"></div>
        `;
        const get = id => root.getElementById(id);
        const toggle = get('toggle');
        const wrap = get('panel');
        const close = get('close');
        panel = { host, name: get('name'), tally: get('tally'), coverage: get('coverage'),
            periodDates: get('period-dates'), customForm: get('custom-dates'), progress: get('progress'),
            step: get('step'), start: get('start'), stop: get('stop'), listen: get('listen'),
            mode: get('mode'), sync: get('sync'), clear: get('clear'), toasts: get('toasts'),
            scheduleApply: get('schedule-apply'), schedulePause: get('schedule-pause'), scheduleStatus: get('schedule-status'),
            ranges: [...root.querySelectorAll('[data-range]')] };
        const scheduleMinutes = get('schedule-minutes');
        if (schedule) scheduleMinutes.value = String(schedule.minutes);
        get('schedule-form').addEventListener('submit', event => {
            event.preventDefault();
            const minutes = scheduleMinutes.valueAsNumber;
            const nextAt = Date.now() + minutes * minuteMilliseconds;
            if (!Number.isSafeInteger(minutes) || minutes < 1 || !Number.isFinite(new Date(nextAt).getTime())) {
                notify('请输入有效的整数分钟数', 'warning');
                return;
            }
            if (saveSchedule({ minutes, nextAt })) renderPanel();
        });
        panel.schedulePause.addEventListener('click', () => {
            if (schedule?.nextAt && saveSchedule({ minutes: schedule.minutes, nextAt: null })) renderPanel();
        });
        updateToastPosition = () => {
            const bounds = host.getBoundingClientRect();
            const height = panel.toasts.offsetHeight + 8;
            const isBelow = page.innerHeight - bounds.bottom >= height;
            const isAbove = !isBelow && bounds.top >= height;
            panel.toasts.style.top = isBelow ? 'calc(100% + 8px)' : isAbove ? 'auto' : '8px';
            panel.toasts.style.bottom = isAbove ? 'calc(100% + 8px)' : 'auto';
        };
        let drag;
        let draggedToggle = false;
        function place(left, top) {
            const rect = host.getBoundingClientRect();
            host.style.right = 'auto';
            host.style.left = Math.max(8, Math.min(left, page.innerWidth - rect.width - 8)) + 'px';
            host.style.top = Math.max(8, Math.min(top, page.innerHeight - rect.height - 8)) + 'px';
            updateToastPosition();
        }
        function togglePanel(open, focus = true) {
            const { left, top } = host.getBoundingClientRect();
            wrap.hidden = !open;
            toggle.hidden = open;
            toggle.setAttribute('aria-expanded', String(open));
            place(left, top);
            if (focus) (open ? close : toggle).focus();
        }
        function attachDrag(handle) {
            handle.addEventListener('pointerdown', event => {
                if (event.button !== 0 || (handle !== toggle && event.target.closest('button'))) return;
                const { left, top } = host.getBoundingClientRect();
                drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top, moved: false };
                handle.setPointerCapture?.(event.pointerId);
            });
            handle.addEventListener('pointermove', event => {
                if (drag?.id !== event.pointerId) return;
                const dx = event.clientX - drag.x;
                const dy = event.clientY - drag.y;
                if (!drag.moved && Math.hypot(dx, dy) < 4) return;
                drag.moved = true;
                place(drag.left + dx, drag.top + dy);
            });
            const finish = event => {
                if (drag?.id !== event.pointerId) return;
                if (drag.moved) {
                    const { left, top } = host.getBoundingClientRect();
                    if (typeof GM_setValue === 'function') GM_setValue(positionKey, { left, top });
                    draggedToggle = handle === toggle;
                    setTimeout(() => { draggedToggle = false; }, 0);
                }
                drag = undefined;
            };
            handle.addEventListener('pointerup', finish);
            handle.addEventListener('pointercancel', finish);
        }
        attachDrag(toggle);
        attachDrag(get('handle'));
        toggle.addEventListener('click', () => { if (!draggedToggle) togglePanel(true); });
        close.addEventListener('click', () => togglePanel(false));
        const customToggle = root.querySelector('[data-range="custom"]');
        const customStart = get('custom-start');
        const customEnd = get('custom-end');
        function showCustomDates(show, focus = true) {
            const { left, top } = host.getBoundingClientRect();
            panel.customForm.hidden = !show;
            customToggle.setAttribute('aria-expanded', String(show));
            if (show) {
                const yesterday = calendarDate(1);
                customStart.max = customEnd.max = yesterday;
                customStart.value = customDates?.start ?? yesterday;
                customEnd.value = customDates?.end ?? yesterday;
            }
            place(left, top);
            renderPanel();
            if (focus) (show ? customStart : customToggle).focus();
        }
        wrap.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;
            if (!panel.customForm.hidden) showCustomDates(false);
            else togglePanel(false);
        });
        for (const item of panel.ranges) item.addEventListener('click', () => {
            if (item === customToggle) {
                showCustomDates(panel.customForm.hidden);
                return;
            }
            if (!panel.customForm.hidden) showCustomDates(false, false);
            void chooseRange(item.dataset.range);
        });
        get('custom-cancel').addEventListener('click', () => showCustomDates(false));
        panel.customForm.addEventListener('submit', async event => {
            event.preventDefault();
            const dates = { start: customStart.value, end: customEnd.value };
            const error = customDateError(dates);
            if (error) notify(error, 'warning');
            else if (await chooseRange('custom', dates)) showCustomDates(false);
        });
        panel.mode.addEventListener('change', () => {
            const value = panel.mode.value;
            if (!remember(syncModeKey, value)) {
                renderPanel();
                notify('暂时无法保存同步模式', 'error');
                return;
            }
            autoSync = value === 'auto';
            renderPanel();
            notify(autoSync ? '已启用自动同步' : '已启用手动同步，回包先进入缓存');
            if (autoSync) void flush();
        });
        panel.sync.addEventListener('click', () => {
            restoreCache();
            if (!jobs.length) {
                if (!summaries.size) notify('没有待同步回包');
                else {
                    for (const summary of summaries.values()) summary.retryAt = 0;
                    void submitSummary();
                }
                return;
            }
            manualDrain = true;
            retryAt = 0;
            notify('正在同步待处理回包');
            void flush();
        });
        panel.clear.addEventListener('click', clearCache);
        panel.start.addEventListener('click', () => void startTask());
        panel.stop.addEventListener('click', () => {
            cycle++;
            saveTask();
            renderPanel();
            notify('采集任务已停止');
        });
        panel.listen.addEventListener('click', () => {
            enabled = !enabled;
            if (!enabled) clearTentative();
            renderPanel();
            notify(enabled ? '开始监听经营概况' : '已暂停监听');
        });
        page.addEventListener('resize', () => {
            if (!host.isConnected) return;
            const { left, top } = host.getBoundingClientRect();
            place(left, top);
        });
        doc.body.append(host);
        const position = preference(positionKey, null);
        if (Number.isFinite(position?.left) && Number.isFinite(position?.top)) place(position.left, position.top);
        if (task) togglePanel(true, false);
        renderPanel();
    }

    doc.addEventListener('click', event => {
        if (event.target?.closest?.(modal + ' ' + shopRow) && shop) transition();
        const tab = event.isTrusted && event.target?.closest?.('[role="tab"]');
        if (atOverview() && !task && tab && overviewTabs()?.includes(tab)) {
            restoreRange = false;
            independentRange = '';
            rangeChoice++;
        }
    }, true);
    autoSync = !hasCache || preference(syncModeKey, 'auto') !== 'manual';
    const savedDates = preference(customRangeKey, null);
    if (!customDateError(savedDates)) customDates = savedDates;
    const savedCampaign = preference(campaignRangeKey, null);
    const savedCampaignPeriod = parsePeriod(savedCampaign?.period);
    if (savedCampaign?.sampledOn === calendarDate() && savedCampaignPeriod?.date_type === promotionDateType
        && savedCampaignPeriod.activity_id) campaign = { period: savedCampaignPeriod, sampledOn: savedCampaign.sampledOn };
    const savedRange = preference(rangeKey, '');
    restoreRange = Object.hasOwn(presetPeriods, savedRange);
    if ((savedRange === 'custom' && customDates) || (savedRange === 'promotion' && campaign)) independentRange = savedRange;
    range = independentRange || (restoreRange ? savedRange : '1');
    restoreCache();
    schedule = readSchedule();
    task = readTask();
    if (task) range = task.range;
    doc.addEventListener('DOMContentLoaded', mountPanel, { once: true });
    mountPanel();
    if (task) void advanceTask();

    setInterval(() => {
        if (!scoped(page)) {
            if (panel) panel.host.hidden = true;
            return;
        }
        mountPanel();
        if (panel) panel.host.hidden = false;
        if (restoreRange && !restoringRange && !task && !running && atOverview() && overviewRange(range)) {
            restoringRange = true;
            const restoring = range;
            const choice = rangeChoice;
            void applyRange(restoring).then(selection => {
                if (selection.independent && choice === rangeChoice) independentRange = restoring;
            }).catch(error => notify(error.message, 'error')).finally(() => {
                restoreRange = false;
                restoringRange = false;
                renderPanel();
            });
        }
        confirmIdentity();
        drainTentative(currentShop());
        void flush();
        void submitSummary();
        renderPanel();
        runScheduledTask();
    }, 750);
})();
