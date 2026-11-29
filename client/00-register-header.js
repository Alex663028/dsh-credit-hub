/**
 * dsh-credit-hub — 浏览器半身（设置 → 积分汇通）。
 *
 * ModuleLoader bundle，依赖 shell 提供的 react。UI 对齐 dsh-our-free-model
 * 的使用体验：渠道卡片化、一键登录（popup 预留 + 自动轮询）、Key 直接填在
 * 预设卡上、首次进入三步引导、网关配方一键复制。
 *
 * 数据两条通道：
 *  - 本插件 REST：/api/credit-hub/*（WorkBuddy 原生渠道、上游、链路、网关、日志）
 *  - channel-pack RPC：connection.rpc.call('/api','channel-pack',…)（与 ofm 同一
 *    端点，渠道包由本插件或 ofm 挂载均可驱动——账号渠道的登录/启停/积分领取）
 *
 * @module client.js
 */

/**
 * 注册包装：作用域隔离 + 幂等 + 有限重试
 *
 *  - 整段放进 IIFE，宿主重复注入时不会因顶层 `const` 重复声明而抛
 *    `Identifier ... has already been declared`（历史上的 NS 冲突 ×4）；
 *  - __DSH_CREDIT_HUB_CLIENT_V1__ 一旦置位，后续注入直接 return，
 *    既挡重复注册，也挡重复排队重试定时器；
 *  - ModuleLoader 暂不可用时不静默跳过：先 console.error 一次，再用
 *    setTimeout(200ms) 有限重试（最多 10 次），就绪后再注册；耗尽仍
 *    未就绪则给出明确告警并放弃，不无限循环、不并发重复注册。
 */
;(function registerCreditHubClient() {
  'use strict'
  const FLAG = '__DSH_CREDIT_HUB_CLIENT_V1__'
  const MAX_RETRY = 10
  const RETRY_MS = 200

  if (window[FLAG]) return
  window[FLAG] = true

  const descriptor = {
  id: 'dsh-credit-hub',
  factory: require => {
    const React = require('react')
    const DICT = {
