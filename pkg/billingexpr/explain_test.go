package billingexpr

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestExplainParamMultipliers(t *testing.T) {
	const exprStr = `tier("base", 180000 * (max(0, min(3600, float(param("duration") ?? 0))) + video_seconds("videos"))) * (param("resolution") == "720p" ? 1.75 : 1) * (param("resolution") == "1080p" ? 3.5 : 1) * (count(param("images") ?? [], true) > 0 ? 1.2 : 1)`

	tests := []struct {
		name     string
		body     string
		expected []ParamMultiplier
	}{
		{
			name: "matched values and array count",
			body: `{"duration":20,"resolution":"720p","images":["a","b"]}`,
			expected: []ParamMultiplier{
				{Name: "resolution", Value: "720p", Ratio: 1.75},
				{Name: "images", Count: 2, Ratio: 1.2},
			},
		},
		{
			name: "unmatched factors of the same param multiply to 1",
			body: `{"duration":20,"resolution":"480p"}`,
			expected: []ParamMultiplier{
				{Name: "resolution", Value: "480p", Ratio: 1},
				{Name: "images", Ratio: 1},
			},
		},
		{
			name: "second factor of the same param applies",
			body: `{"resolution":"1080p"}`,
			expected: []ParamMultiplier{
				{Name: "resolution", Value: "1080p", Ratio: 3.5},
				{Name: "images", Ratio: 1},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ExplainParamMultipliers(exprStr, RequestInput{Body: []byte(tt.body)})
			assert.Equal(t, tt.expected, got)
		})
	}
}

func TestExplainUnitPrice(t *testing.T) {
	for _, tc := range []struct {
		name  string
		expr  string
		price float64
		unit  string
		ok    bool
	}{
		{"per second with reference video", `tier("base", 27000 * (max(0, min(3600, float(param("duration") ?? 0))) + video_seconds("videos"))) * (param("resolution") == "720p" ? 1.75 : 1)`, 0.027, "second", true},
		{"wrapped by editor", `(tier("base", 180000 * float(param("seconds") ?? 0))) * (param("resolution") == "720p" ? 1.75 : 1)`, 0.18, "second", true},
		{"fixed per call", `tier("base", fixed(0.16)) * (param("resolution") == "4k" ? 1.6 : 1)`, 0.16, "request", true},
		{"legacy per call", `tier("base", 150000)`, 0.15, "request", true},
		{"token pricing is not a unit price", `tier("base", p * 2 + c * 8)`, 0, "", false},
		{"multiple tiers are ambiguous", `len <= 1000 ? tier("a", fixed(0.1)) : tier("b", fixed(0.2))`, 0, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			price, unit, ok := ExplainUnitPrice(tc.expr)
			assert.Equal(t, tc.ok, ok)
			assert.InDelta(t, tc.price, price, 1e-12)
			assert.Equal(t, tc.unit, unit)
		})
	}
}

func TestExplainParamMultipliersIgnoresTierOnlyExpr(t *testing.T) {
	got := ExplainParamMultipliers(`tier("base", p * 2 + c * 8)`, RequestInput{Body: []byte(`{"resolution":"720p"}`)})
	assert.Empty(t, got)
}

// TestExplainMultipliersAndChargesInsideTier pins that multipliers written
// inside tier()'s price argument (the additive per-item form) are still shown
// in the consume log, and that item_count charges are explained with the
// request's actual element count.
func TestExplainMultipliersAndChargesInsideTier(t *testing.T) {
	const exprStr = `tier("base", 20000 * (param("resolution") == "1k" ? 1 : 1) * (param("resolution") == "4k" ? 1.6 : 1) + item_count("images") * 50000)`
	body := []byte(`{"resolution":"4k","images":["a","b",""]}`)

	assert.Equal(t, []ParamMultiplier{
		{Name: "resolution", Value: "4k", Ratio: 1.6},
	}, ExplainParamMultipliers(exprStr, RequestInput{Body: body}))

	assert.Equal(t, []ParamMultiplier{
		{Name: "images", Count: 2, ChargeUSD: 0.1},
	}, ExplainItemCharges(exprStr, RequestInput{Body: body}))

	// 没有上传图片时不产生加价项
	assert.Empty(t, ExplainItemCharges(exprStr, RequestInput{Body: []byte(`{"resolution":"1k"}`)}))
}

// TestExplainParamMultipliersItemPresence pins that "when the path has items"
// multipliers — (item_count("videos") > 0 ? 1.2 : 1) — reach the consume log
// with the request's effective (non-empty) element count, so the logged ratio
// explains the charge for reference-video / reference-image requests.
func TestExplainParamMultipliersItemPresence(t *testing.T) {
	const baseExpr = `tier("base", 300000 * (max(2, min(45, float(param("duration") ?? 0))))) * (param("resolution") == "720p" ? 1.75 : 1) * (item_count("videos") > 0 ? 1.2 : 1)`
	resolution720p := ParamMultiplier{Name: "resolution", Value: "720p", Ratio: 1.75}

	tests := []struct {
		name     string
		expr     string
		body     string
		expected []ParamMultiplier
	}{
		{
			name:     "items present apply the ratio",
			expr:     baseExpr,
			body:     `{"duration":10,"resolution":"720p","videos":["https://a.mp4","https://b.mp4"]}`,
			expected: []ParamMultiplier{resolution720p, {Name: "videos", Count: 2, Ratio: 1.2}},
		},
		{
			name:     "empty array counts as absent",
			expr:     baseExpr,
			body:     `{"duration":10,"resolution":"720p","videos":[]}`,
			expected: []ParamMultiplier{resolution720p, {Name: "videos", Count: 0, Ratio: 1}},
		},
		{
			name:     "blank entries count as absent",
			expr:     baseExpr,
			body:     `{"duration":10,"resolution":"720p","videos":[""]}`,
			expected: []ParamMultiplier{resolution720p, {Name: "videos", Count: 0, Ratio: 1}},
		},
		{
			name:     "scalar url counts as one item",
			expr:     baseExpr,
			body:     `{"duration":10,"resolution":"720p","videos":"https://a.mp4"}`,
			expected: []ParamMultiplier{resolution720p, {Name: "videos", Count: 1, Ratio: 1.2}},
		},
		{
			name:     "video_count alias with >= 1",
			expr:     `tier("base", 300000) * (param("resolution") == "720p" ? 1.75 : 1) * (video_count("videos") >= 1 ? 1.2 : 1)`,
			body:     `{"resolution":"720p","videos":["https://a.mp4"]}`,
			expected: []ParamMultiplier{resolution720p, {Name: "videos", Count: 1, Ratio: 1.2}},
		},
		{
			name:     "other thresholds are not shown",
			expr:     `tier("base", 300000) * (param("resolution") == "720p" ? 1.75 : 1) * (item_count("videos") > 1 ? 1.2 : 1)`,
			body:     `{"resolution":"720p","videos":["https://a.mp4","https://b.mp4"]}`,
			expected: []ParamMultiplier{resolution720p},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := CompileFromCache(tt.expr)
			require.NoError(t, err)

			got := ExplainParamMultipliers(tt.expr, RequestInput{Body: []byte(tt.body)})
			assert.Equal(t, tt.expected, got)
		})
	}
}
