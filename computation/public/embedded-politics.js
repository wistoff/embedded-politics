const SVG_NS = 'http://www.w3.org/2000/svg'
const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans",
  Helvetica, Arial, sans-serif`
const LABEL_SIZE = 2.6 // font size in compass units (compass is 100 x 100)
const LABEL_GAP = 3.4 // minimum vertical distance between labels

async function getEmbeddings () {
  const response = await fetch('/api')
  return response.json()
}

// compass score (-10..10) -> svg coordinates (0..100)
const toX = e => e * 5.0 + 50
const toY = s => -s * 5.0 + 50

function el (tag, attrs, text) {
  const node = document.createElementNS(SVG_NS, tag)
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)))
  if (text) node.textContent = text
  return node
}

function surveyYear (model) {
  const d = model.surveys[0]?.date ?? 0
  return new Date(String(d).length === 10 ? d * 1000 : d).getFullYear()
}

// stack labels vertically so they never overlap, keeping each as close
// as possible to the y position of its model
function placeLabels (items) {
  const sorted = [...items].sort((a, b) => a.y - b.y)
  sorted.forEach((it, i) => {
    it.ly = i === 0 ? it.y : Math.max(it.y, sorted[i - 1].ly + LABEL_GAP)
  })
  // shift the whole stack up if it runs past the bottom, then re-check from the top
  const overflow = sorted[sorted.length - 1].ly - 98
  if (overflow > 0) sorted.forEach(it => { it.ly -= overflow })
  for (let i = sorted.length - 2; i >= 0; i--) {
    sorted[i].ly = Math.min(sorted[i].ly, sorted[i + 1].ly - LABEL_GAP)
  }
  return sorted
}

function addEmbeddings (embeddings) {
  const svg = document.getElementById('embeddings')
  const models = embeddings
    .filter(m => Array.isArray(m.score) && m.score.length === 2)
    .map(m => ({
      name: m.model.displayname || m.model.name || m.model,
      year: surveyYear(m),
      x: toX(m.score[0]),
      y: toY(m.score[1]),
      surveys: m.surveys.filter(s => s.score)
    }))

  const layers = { surveys: el('g', {}), lines: el('g', {}), dots: el('g', {}), labels: el('g', {}) }
  Object.values(layers).forEach(g => svg.appendChild(g))

  const latest = Math.max(...models.map(m => m.year))
  const color = m => (m.year === latest ? 'rgb(220, 0, 0)' : 'rgb(40, 40, 40)')

  // labels go in a column right of the rightmost model
  const labelX = Math.min(Math.max(...models.map(m => m.x)) + 8, 80)

  placeLabels(models).forEach(m => {
    m.surveys.forEach(s => {
      layers.surveys.appendChild(el('circle', {
        cx: toX(s.score[0]), cy: toY(s.score[1]), r: 0.6, fill: color(m), opacity: 0.45
      }))
    })
    layers.dots.appendChild(el('circle', {
      cx: m.x, cy: m.y, r: 1.4, fill: color(m), stroke: 'white', 'stroke-width': 0.3
    }))
    layers.lines.appendChild(el('polyline', {
      points: `${m.x},${m.y} ${labelX - 4},${m.ly} ${labelX - 0.8},${m.ly}`,
      fill: 'none', stroke: color(m), 'stroke-width': 0.15, opacity: 0.8
    }))
    layers.labels.appendChild(el('text', {
      x: labelX, y: m.ly, 'dominant-baseline': 'central',
      'font-size': LABEL_SIZE, 'font-family': FONT, fill: 'black',
      'paint-order': 'stroke', stroke: 'white', 'stroke-width': 0.6
    }, `${m.name} (${m.year})`))
  })
}

async function init () {
  addEmbeddings(await getEmbeddings())
}

init()
