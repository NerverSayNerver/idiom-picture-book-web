/**
 * 补充初始绘本（幂等 / 可断点续跑）
 *
 * 与 worker 的区别：worker 走 DB 任务队列、一本书从头到尾不可中断；
 * 这个脚本面向"补库"场景，逐本逐图检查落盘文件，已存在的图片直接跳过，
 * 分镜结果缓存在书目录下的 decompose.json，重跑不会重新消耗 LLM。
 *
 * 用法:
 *   npx tsx scripts/seed-books.ts                        # 跑默认清单
 *   npx tsx scripts/seed-books.ts --category=idiom       # 只跑某个品类
 *   npx tsx scripts/seed-books.ts --items=愚公移山,江雪   # 指定条目
 *   npx tsx scripts/seed-books.ts --force-decompose      # 丢弃分镜缓存重新分解
 *
 * 前置条件: .env.local 里有可用的 AGNES_API_KEY（LLM + 生图）
 */

import { config } from 'dotenv'
import { resolve } from 'path'
config({ path: resolve(process.cwd(), '.env.local') })

import { promises as fs } from 'fs'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import { decomposeSource } from '../app/actions/decompose'
import { generateSceneImage, generateSceneImageWithRef } from '../app/actions/generate'
import { saveBook } from '../lib/save-book'
import { buildEnhancedPrompt } from '../lib/prompts'
import { getContentInfo } from '../lib/content-info'
import { sanitizeFilename, validateCategory } from '../lib/path-security'
import type { ContentCategory, IdiomDecomposition, PictureBook } from '../lib/types'

const GENERATED_DIR = path.join(process.cwd(), 'public', 'generated')

/** 默认补库清单：经典必读，避开库里已有书目 */
const SEED_TARGETS: Array<{ category: ContentCategory; sourceText: string }> = [
  { category: 'idiom', sourceText: '胸有成竹' }, // 上次中断，已画完 5 张
  { category: 'idiom', sourceText: '愚公移山' },
  { category: 'idiom', sourceText: '画龙点睛' },
  { category: 'poetry', sourceText: '江雪' },
  { category: 'poetry', sourceText: '游子吟' },
  { category: 'nursery-rhyme', sourceText: '小星星' },
  { category: 'nursery-rhyme', sourceText: '丢手绢' },
  { category: 'proverb', sourceText: '百闻不如一见' },
  { category: 'proverb', sourceText: '磨刀不误砍柴工' },
  { category: 'fairy-tale', sourceText: '龟兔赛跑' },
  { category: 'fairy-tale', sourceText: '丑小鸭' },
]

const args = process.argv.slice(2)
const categoryArg = args.find((a) => a.startsWith('--category='))?.split('=')[1]
const itemsArg = args.find((a) => a.startsWith('--items='))?.split('=')[1]
const forceDecompose = args.includes('--force-decompose')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function fileExists(filePath: string, minBytes = 1024): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath)
    return stat.isFile() && stat.size >= minBytes
  } catch {
    return false
  }
}

async function downloadImage(url: string, filePath: string): Promise<void> {
  const resp = await fetch(url)
  if (!resp.ok) throw new Error(`下载失败: ${resp.status} ${url}`)
  const buf = Buffer.from(await resp.arrayBuffer())
  if (buf.byteLength < 1024) throw new Error(`下载内容异常（${buf.byteLength}B）: ${url}`)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, buf)
}

/** 取首张已落盘的图片作为 img2img 参考，保证同书角色/画风一致 */
async function findReferenceImage(outDir: string, currentSceneId: number): Promise<string | undefined> {
  for (let i = 1; i < currentSceneId; i++) {
    const refPath = path.join(outDir, `${i}.png`)
    if (await fileExists(refPath)) {
      const buf = await fs.readFile(refPath)
      return `data:image/png;base64,${buf.toString('base64')}`
    }
  }
  return undefined
}

async function getDecomposition(
  sourceText: string,
  category: ContentCategory,
  outDir: string
): Promise<IdiomDecomposition> {
  const cachePath = path.join(outDir, 'decompose.json')
  if (!forceDecompose && (await fileExists(cachePath, 16))) {
    const cached = JSON.parse(await fs.readFile(cachePath, 'utf-8')) as IdiomDecomposition
    if (Array.isArray(cached.scenes) && cached.scenes.length > 0) {
      console.log(`  [1/3] 复用分镜缓存（${cached.scenes.length} 个场景）`)
      return cached
    }
  }

  console.log('  [1/3] LLM 场景分解...')
  const decomposition = await decomposeSource(sourceText, category)
  await fs.mkdir(outDir, { recursive: true })
  await fs.writeFile(cachePath, JSON.stringify(decomposition, null, 2), 'utf-8')
  console.log(`  → 分解完成: ${decomposition.scenes.length} 个场景`)
  return decomposition
}

async function seedBook(target: { category: ContentCategory; sourceText: string }): Promise<'generated' | 'skipped'> {
  const category = validateCategory(target.category) as ContentCategory
  const safeName = sanitizeFilename(target.sourceText)
  const outDir = path.join(GENERATED_DIR, category, safeName)

  // 已完整落库（book.json 存在且每张图都在）则跳过
  const bookJsonPath = path.join(outDir, 'book.json')
  if (await fileExists(bookJsonPath, 64)) {
    const existing = JSON.parse(await fs.readFile(bookJsonPath, 'utf-8')) as PictureBook
    const sceneCount = Array.isArray(existing.scenes) ? existing.scenes.length : 0
    let complete = sceneCount > 0
    for (let i = 1; complete && i <= sceneCount; i++) {
      complete = await fileExists(path.join(outDir, `${i}.png`))
    }
    if (complete) {
      console.log(`  已存在且完整（${sceneCount} 场景），跳过`)
      return 'skipped'
    }
  }

  const decomposition = await getDecomposition(target.sourceText, category, outDir)
  const total = decomposition.scenes.length

  // [2/3] 逐场景生图，已有图片直接复用
  const imageUrls: string[] = []
  for (let i = 0; i < total; i++) {
    const scene = decomposition.scenes[i]
    const sceneId = i + 1
    const pngPath = path.join(outDir, `${sceneId}.png`)
    const localUrl = `/generated/${category}/${safeName}/${sceneId}.png`

    if (await fileExists(pngPath)) {
      console.log(`  [2/3] 场景 ${sceneId}/${total} 已存在，复用`)
      imageUrls.push(localUrl)
      continue
    }

    console.log(`  [2/3] 场景 ${sceneId}/${total}: ${scene.title}`)
    const enhancedPrompt = buildEnhancedPrompt({
      meaning: decomposition.meaning,
      characterDescription: decomposition.characterDescription,
      styleDescription: decomposition.styleDescription,
      sceneId,
      sceneTitle: scene.title,
      sceneDescription: scene.description,
      compositionHint: scene.compositionHint,
      scenePrompt: scene.prompt,
    })

    const ref = await findReferenceImage(outDir, sceneId)
    const started = Date.now()
    const remoteUrl = ref
      ? await generateSceneImageWithRef(enhancedPrompt, ref)
      : await generateSceneImage(enhancedPrompt)
    await downloadImage(remoteUrl, pngPath)
    imageUrls.push(localUrl)
    console.log(`    ✓ ${Math.round((Date.now() - started) / 1000)}s`)

    if (i < total - 1) await sleep(2000)
  }

  // 任何一张缺失都不落库，避免首页出现点开 404 的幽灵条目
  const missing: number[] = []
  for (let i = 0; i < total; i++) {
    if (!(await fileExists(path.join(outDir, `${i + 1}.png`)))) missing.push(i + 1)
  }
  if (missing.length > 0) {
    throw new Error(`场景 ${missing.join(',')} 图片缺失，暂不写入 book.json`)
  }

  // [3/3] 组装 + 落库（saveBook 会同步 index.json 并生成 webp 派生档位）
  console.log('  [3/3] 保存 book.json + index.json')
  const info = getContentInfo(target.sourceText, category)
  const book: PictureBook = {
    id: uuidv4(),
    category,
    sourceText: target.sourceText,
    title: target.sourceText,
    idiom: target.sourceText,
    meaning: decomposition.meaning || info?.meaning || '',
    author: info?.author,
    dynasty: info?.dynasty,
    fullText: info?.fullText,
    createdAt: new Date().toISOString(),
    scenes: decomposition.scenes.map((s, i) => ({
      ...s,
      id: i + 1,
      imageUrl: imageUrls[i],
    })),
  }

  await saveBook(book)
  console.log(`  ✅ 完成: ${category}/${safeName}（${total} 场景）`)
  return 'generated'
}

async function main() {
  let targets = SEED_TARGETS
  if (categoryArg) {
    const category = validateCategory(categoryArg)
    targets = targets.filter((t) => t.category === category)
  }
  if (itemsArg) {
    const wanted = new Set(itemsArg.split(',').map((s) => s.trim()).filter(Boolean))
    targets = targets.filter((t) => wanted.has(t.sourceText) || wanted.has(sanitizeFilename(t.sourceText)))
  }

  console.log(`📚 待处理 ${targets.length} 本：${targets.map((t) => t.sourceText).join('、')}`)

  const stats = { generated: 0, skipped: 0, failed: 0 }
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i]
    console.log(`\n[${i + 1}/${targets.length}] ${target.category} / ${target.sourceText}`)
    try {
      const result = await seedBook(target)
      stats[result === 'generated' ? 'generated' : 'skipped']++
    } catch (err) {
      stats.failed++
      console.error(`  ❌ 失败: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (i < targets.length - 1) await sleep(1500)
  }

  console.log(
    `\n=== 完成：新生成 ${stats.generated} 本，跳过 ${stats.skipped} 本，失败 ${stats.failed} 本 ===`
  )
}

main().catch((err) => {
  console.error('致命错误:', err)
  process.exit(1)
})
