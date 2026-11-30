// lib/generation/config.ts
// 从环境变量读取 Provider 配置，提供 Agnes 默认值向后兼容

import type { ImageProviderConfig, VideoProviderConfig } from './types'

/** LLM 对话配置（场景拆分 / 推荐等 OpenAI 兼容端点） */
export function getLlmConfig(): { apiBase: string; apiKey: string; model: string } {
  return {
    apiBase: process.env.LLM_API_BASE || 'https://apihub.agnes-ai.com/v1',
    apiKey: process.env.LLM_API_KEY || process.env.AGNES_API_KEY || '',
    // agnes-2.0-flash 已下线（接口返回 get_channel_failed），默认升级到 3.0-flash；
    // 需要更强分镜质量可用 LLM_MODEL=agnes-3.0-pro
    model: process.env.LLM_MODEL || 'agnes-3.0-flash',
  }
}

/** 生图 Provider 配置（含 provider 名称） */
export function getImageProviderConfig(): ImageProviderConfig & { provider: string } {
  return {
    provider: process.env.IMAGE_PROVIDER || 'agnes',
    apiKey: process.env.IMAGE_API_KEY || process.env.AGNES_API_KEY || '',
    baseUrl: process.env.IMAGE_API_BASE || 'https://apihub.agnes-ai.com/v1',
    model: process.env.IMAGE_MODEL || 'agnes-image-2.5-flash',
  }
}

/** 视频 Provider 配置（含 provider 名称） */
export function getVideoProviderConfig(): VideoProviderConfig & { provider: string } {
  return {
    provider: process.env.VIDEO_PROVIDER || 'agnes',
    apiKey: process.env.VIDEO_API_KEY || process.env.AGNES_API_KEY || '',
    baseUrl: process.env.VIDEO_API_BASE || 'https://apihub.agnes-ai.com',
    // 2.5-flash 为 720P 限免档；需要 1080P/2K 用 VIDEO_MODEL=agnes-video-2.5（付费）
    model: process.env.VIDEO_MODEL || 'agnes-video-2.5-flash',
    // Video 2.5 用秒数描述时长（4-12），旧的 VIDEO_FRAMES/VIDEO_FPS 仅作为兜底换算来源
    defaultSeconds: process.env.VIDEO_SECONDS ? parseInt(process.env.VIDEO_SECONDS, 10) : 10,
    defaultFrames: process.env.VIDEO_FRAMES ? parseInt(process.env.VIDEO_FRAMES, 10) : 241,
    defaultFps: process.env.VIDEO_FPS ? parseInt(process.env.VIDEO_FPS, 10) : 24,
  }
}
