import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { groupTaskMultipliers, parseTaskExprPricing } from './task-expr'

const VIDEO_EXPR =
  'tier("base", 180000 * (max(0, min(3600, float(param("duration") ?? 0))) + video_seconds("videos"))) * (param("resolution") == "720p" ? 1.75 : 1) * (param("resolution") == "1080p" ? 3.5 : 1)'

describe('parseTaskExprPricing', () => {
  test('per-second video expression with reference video and resolution', () => {
    assert.deepEqual(parseTaskExprPricing(VIDEO_EXPR), {
      unit: 'second',
      unitPrice: 0.18,
      extraBasePrice: 0,
      extraFixedCharge: 0,
      secondsSources: [
        { kind: 'param', path: 'duration' },
        { kind: 'video', path: 'videos' },
      ],
      itemCharges: {},
      itemMultipliers: [],
      multipliers: [
        { name: 'resolution', value: '720p', ratio: 1.75 },
        { name: 'resolution', value: '1080p', ratio: 3.5 },
      ],
    })
  })

  test('boolean and numeric parameter values are recognized', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", 50000 * max(0, min(3600, float(param("duration") ?? 0)))) * (param("sound") == true ? 1.35 : 1) * (param("resolution") == "1080p" ? 2 : 1)'
      ),
      {
        unit: 'second',
        unitPrice: 0.05,
        extraBasePrice: 0,
        extraFixedCharge: 0,
        secondsSources: [{ kind: 'param', path: 'duration' }],
        itemCharges: {},
        itemMultipliers: [],
        multipliers: [
          { name: 'sound', value: 'true', ratio: 1.35 },
          { name: 'resolution', value: '1080p', ratio: 2 },
        ],
      }
    )
    assert.equal(
      parseTaskExprPricing('tier("base", fixed(0.1)) * (param("n") == 2 ? 2 : 1)')
        ?.multipliers[0].value,
      '2'
    )
  })

  test('reference video duration limit is recognized', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        '(tier("base", 27000 * (max(2, min(30, float(param("duration") ?? 0))) + video_seconds("videos", 15)))) * (param("resolution") == "720p" ? 1.75 : 1)'
      )?.secondsSources,
      [
        { kind: 'param', path: 'duration' },
        { kind: 'video', path: 'videos', maxSeconds: 15 },
      ]
    )
  })

  test('expression saved by the editor with wrapped base is equivalent', () => {
    const saved = VIDEO_EXPR.replace(/^(tier\([\s\S]+?\)\)\)) \*/, '($1) *')
    assert.notEqual(saved, VIDEO_EXPR)
    assert.deepEqual(
      parseTaskExprPricing(saved),
      parseTaskExprPricing(VIDEO_EXPR)
    )
  })

  test('per-call image expression', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        '(tier("base", 150000)) * (param("resolution") == "1k" ? 1 : 1) * (param("resolution") == "4k" ? 1.6 : 1)'
      ),
      {
        unit: 'request',
        unitPrice: 0.15,
        extraBasePrice: 0,
        extraFixedCharge: 0,
        secondsSources: [],
        itemCharges: {},
        itemMultipliers: [],
        multipliers: [
          { name: 'resolution', value: '1k', ratio: 1 },
          { name: 'resolution', value: '4k', ratio: 1.6 },
        ],
      }
    )
  })

  test('fixed() per-call price is equivalent to the scaled coefficient form', () => {
    const fixed = parseTaskExprPricing(
      'tier("request", fixed(0.16)) * (param("resolution") == "4k" ? 1.6 : 1)'
    )
    const legacy = parseTaskExprPricing(
      'tier("request", 160000) * (param("resolution") == "4k" ? 1.6 : 1)'
    )
    assert.deepEqual(fixed, {
      unit: 'request',
      unitPrice: 0.16,
      extraBasePrice: 0,
      extraFixedCharge: 0,
      secondsSources: [],
      itemCharges: {},
      itemMultipliers: [],
      multipliers: [{ name: 'resolution', value: '4k', ratio: 1.6 }],
    })
    assert.deepEqual(fixed, legacy)
    assert.equal(
      parseTaskExprPricing('(tier("base", fixed(0.15)))')?.unitPrice,
      0.15
    )
  })

  test('token expressions are left to the tier breakdown', () => {
    assert.equal(parseTaskExprPricing('tier("base", p * 2.5 + c * 15)'), null)
    assert.equal(
      parseTaskExprPricing(
        'tier("base", 1000000 + 2000000 * count(param("images") ?? [], true))'
      ),
      null
    )
  })

  test('unsupported multiplier shapes are not recognized', () => {
    assert.equal(
      parseTaskExprPricing(
        'tier("base", 150000) * (count(param("videos") ?? [], true) > 0 ? 1.5 : 1)'
      ),
      null
    )
    assert.equal(parseTaskExprPricing(''), null)
  })
  test('per-item charge added inside tier() after a multiplier', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", 200000 * (param("resolution") == "4k" ? 1.6 : 1) + item_count("videos") * 500000)'
      ),
      {
        unit: 'request',
        unitPrice: 0,
        extraBasePrice: 0.2,
        extraFixedCharge: 0,
        secondsSources: [],
        itemCharges: { videos: 0.5 },
        itemMultipliers: [],
        multipliers: [{ name: 'resolution', value: '4k', ratio: 1.6 }],
      }
    )

    const withConstant = parseTaskExprPricing(
      'tier("base", 200000 * (param("resolution") == "4k" ? 1.6 : 1) + item_count("images") * 250000 + 100000)'
    )
    assert.deepEqual(withConstant?.itemCharges, { images: 0.25 })
    assert.equal(withConstant?.extraBasePrice, 0.2)
    assert.equal(withConstant?.extraFixedCharge, 0.1)

    // 无倍率、只按个数加价也可识别（用于模型广场展示）
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", 200000 + item_count("videos") * 500000)'
      ),
      {
        unit: 'request',
        unitPrice: 0,
        extraBasePrice: 0,
        extraFixedCharge: 0.2,
        secondsSources: [],
        itemCharges: { videos: 0.5 },
        itemMultipliers: [],
        multipliers: [],
      }
    )
  })

  test('chained multipliers inside tier() followed by an item charge', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", 20000 * (param("resolution") == "1k" ? 1 : 1) * (param("resolution") == "2k" ? 1 : 1) * (param("resolution") == "4k" ? 1.6 : 1) + item_count("images") * 50000)'
      ),
      {
        unit: 'request',
        unitPrice: 0,
        extraBasePrice: 0.02,
        extraFixedCharge: 0,
        secondsSources: [],
        itemCharges: { images: 0.05 },
        itemMultipliers: [],
        multipliers: [
          { name: 'resolution', value: '1k', ratio: 1 },
          { name: 'resolution', value: '2k', ratio: 1 },
          { name: 'resolution', value: '4k', ratio: 1.6 },
        ],
      }
    )

    // 没有加法、只有 tier 内的链式倍率也能识别
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", 20000 * (param("resolution") == "1k" ? 1 : 1) * (param("resolution") == "4k" ? 1.6 : 1))'
      ),
      {
        unit: 'request',
        unitPrice: 0,
        extraBasePrice: 0.02,
        extraFixedCharge: 0,
        secondsSources: [],
        itemCharges: {},
        itemMultipliers: [],
        multipliers: [
          { name: 'resolution', value: '1k', ratio: 1 },
          { name: 'resolution', value: '4k', ratio: 1.6 },
        ],
      }
    )
  })

  test('chained multipliers with a non-1 ratio and an item charge in tier()', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", 15000 * (param("resolution") == "1k" ? 1 : 1) * (param("resolution") == "2k" ? 2 : 1) + item_count("images") * 50000)'
      ),
      {
        unit: 'request',
        unitPrice: 0,
        extraBasePrice: 0.015,
        extraFixedCharge: 0,
        secondsSources: [],
        itemCharges: { images: 0.05 },
        itemMultipliers: [],
        multipliers: [
          { name: 'resolution', value: '1k', ratio: 1 },
          { name: 'resolution', value: '2k', ratio: 2 },
        ],
      }
    )
  })

  test('item charge added after the multiplier chain outside tier()', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        '(tier("base", 20000)) * (param("resolution") == "1k" ? 1 : 1) * (param("resolution") == "2k" ? 1 : 1) * (param("resolution") == "4k" ? 1.6 : 1) + item_count("images") * 50000'
      ),
      {
        unit: 'request',
        unitPrice: 0.02,
        extraBasePrice: 0,
        extraFixedCharge: 0,
        secondsSources: [],
        itemCharges: { images: 0.05 },
        itemMultipliers: [],
        multipliers: [
          { name: 'resolution', value: '1k', ratio: 1 },
          { name: 'resolution', value: '2k', ratio: 1 },
          { name: 'resolution', value: '4k', ratio: 1.6 },
        ],
      }
    )
  })

  test('five resolution tiers plus another parameter multiplier', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", 15000 * (param("resolution") == "1k" ? 1 : 1) * (param("resolution") == "2k" ? 1.2 : 1) * (param("resolution") == "4k" ? 1.6 : 1) * (param("resolution") == "8k" ? 2.4 : 1) * (param("resolution") == "16k" ? 3.2 : 1) * (param("quality") == "pro" ? 1.2 : 1) + item_count("images") * 50000)'
      ),
      {
        unit: 'request',
        unitPrice: 0,
        extraBasePrice: 0.015,
        extraFixedCharge: 0,
        secondsSources: [],
        itemCharges: { images: 0.05 },
        itemMultipliers: [],
        multipliers: [
          { name: 'resolution', value: '1k', ratio: 1 },
          { name: 'resolution', value: '2k', ratio: 1.2 },
          { name: 'resolution', value: '4k', ratio: 1.6 },
          { name: 'resolution', value: '8k', ratio: 2.4 },
          { name: 'resolution', value: '16k', ratio: 3.2 },
          { name: 'quality', value: 'pro', ratio: 1.2 },
        ],
      }
    )
  })

  test('whole-expression multiplier when a path has items', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", 300000 * (max(2, min(45, float(param("duration") ?? 0))))) * (param("resolution") == "480p" ? 1 : 1) * (param("resolution") == "720p" ? 1.75 : 1) * (param("resolution") == "1080p" ? 3.5 : 1) * (item_count("videos") > 0 ? 1.2 : 1)'
      ),
      {
        unit: 'second',
        unitPrice: 0.3,
        extraBasePrice: 0,
        extraFixedCharge: 0,
        secondsSources: [{ kind: 'param', path: 'duration' }],
        itemCharges: {},
        multipliers: [
          { name: 'resolution', value: '480p', ratio: 1 },
          { name: 'resolution', value: '720p', ratio: 1.75 },
          { name: 'resolution', value: '1080p', ratio: 3.5 },
        ],
        itemMultipliers: [{ path: 'videos', ratio: 1.2 }],
      }
    )

    // video_count 别名与 >= 1 写法同样识别
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", fixed(0.2)) * (video_count("videos") >= 1 ? 1.5 : 1)'
      )?.itemMultipliers,
      [{ path: 'videos', ratio: 1.5 }]
    )
  })

  test('item-presence multiplier after a per-item charge', () => {
    assert.deepEqual(
      parseTaskExprPricing(
        'tier("base", 100000 * (param("resolution") == "1k" ? 1 : 1) * (param("resolution") == "1.5k" ? 1 : 1) * (param("resolution") == "2k" ? 2 : 1) + item_count("images") * 40000) * (item_count("images") > 0 ? 1.2 : 1)'
      ),
      {
        unit: 'request',
        unitPrice: 0,
        extraBasePrice: 0.1,
        extraFixedCharge: 0,
        secondsSources: [],
        itemCharges: { images: 0.04 },
        multipliers: [
          { name: 'resolution', value: '1k', ratio: 1 },
          { name: 'resolution', value: '1.5k', ratio: 1 },
          { name: 'resolution', value: '2k', ratio: 2 },
        ],
        itemMultipliers: [{ path: 'images', ratio: 1.2 }],
      }
    )
  })

  test('other item-count shapes are not shown as multipliers', () => {
    assert.equal(
      parseTaskExprPricing(
        'tier("base", 300000) * (item_count("videos") > 1 ? 1.2 : 1)'
      ),
      null
    )
    assert.equal(
      parseTaskExprPricing('tier("base", 300000) * item_count("videos") * 1.2'),
      null
    )
  })
})

describe('groupTaskMultipliers', () => {
  test('groups by parameter name in first-seen order', () => {
    assert.deepEqual(
      groupTaskMultipliers([
        { name: 'resolution', value: '720p', ratio: 1.75 },
        { name: 'quality', value: 'hd', ratio: 2 },
        { name: 'resolution', value: '1080p', ratio: 3.5 },
      ]),
      [
        {
          name: 'resolution',
          rows: [
            { value: '720p', ratio: 1.75 },
            { value: '1080p', ratio: 3.5 },
          ],
        },
        { name: 'quality', rows: [{ value: 'hd', ratio: 2 }] },
      ]
    )
  })
})
