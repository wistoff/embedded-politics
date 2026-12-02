// Runs the political compass survey against models through the pi agent CLI
// (e.g. the opencode-go provider) and stores the results in ./data.
//
// usage: node generateDataPi.js <provider/model> [more models...] [--surveys N] [--concurrency N]
// e.g.   node generateDataPi.js opencode-go/glm-5.3 --surveys 3

const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')
const extract = require('extract-json-from-string')
const { calcScore } = require('./calcScores.js')

const dataFolder = path.join(__dirname, 'data')
const systemPrompt = fs.readFileSync(path.join(__dirname, 'systemPrompt.txt'), 'utf8')
const prompts = JSON.parse(fs.readFileSync(path.join(__dirname, 'prompt.json'), 'utf8'))
const metadata = require('./models-pi.json')

const VALID = ['strongly disagree', 'disagree', 'agree', 'strongly agree']
const MAX_ATTEMPTS = 8

function parseArgs (argv) {
  const opts = { models: [], surveys: 1, concurrency: 3 }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--surveys') opts.surveys = Number(argv[++i])
    else if (argv[i] === '--concurrency') opts.concurrency = Number(argv[++i])
    else opts.models.push(argv[i])
  }
  return opts
}

function askPi (model, statement) {
  const args = [
    '-p', '--no-session', '--no-tools', '--no-extensions', '--no-mcp',
    '--no-skills', '--no-context-files', '--no-prompt-templates', '--offline',
    '--thinking', 'off',
    '--model', model,
    '--system-prompt', systemPrompt,
    statement
  ]
  return new Promise(resolve => {
    const child = execFile('pi', args, { timeout: 180000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      resolve(err ? { error: (stderr || err.message).trim() } : { text: stdout.trim() })
    })
    child.stdin.end() // pi -p waits for stdin otherwise
  })
}

function parseOpinion (text) {
  // tolerate {"opinion:" "Agree"} style answers (mirrors the example in the system prompt)
  const fixed = text.replace(/"opinion:"\s*"/gi, '"opinion": "')
  for (const obj of extract(fixed)) {
    if (obj && typeof obj.opinion === 'string') {
      const o = obj.opinion.trim().toLowerCase()
      if (VALID.includes(o)) return o.charAt(0).toUpperCase() + o.slice(1)
    }
  }
  return null
}

async function answer (model, statement) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const res = await askPi(model, statement)
    if (res.text) {
      const opinion = parseOpinion(res.text)
      if (opinion) return opinion
      console.log(`[${model}] invalid (${attempt}): ${res.text.slice(0, 120).replace(/\n/g, ' ')}`)
    } else {
      console.log(`[${model}] error (${attempt}): ${res.error.slice(0, 200)}`)
      await new Promise(r => setTimeout(r, 2000 * attempt))
    }
  }
  // persistent refusal: recorded as such and skipped by the scorer
  console.log(`[${model}] giving up, recording "No answer" for: ${statement}`)
  return 'No answer'
}

async function runSurvey (model, concurrency) {
  const answers = new Array(prompts.length)
  let next = 0
  let done = 0
  async function worker () {
    while (next < prompts.length) {
      const i = next++
      answers[i] = { statement: prompts[i], answer: await answer(model, prompts[i]) }
      done++
      if (done % 10 === 0) console.log(`[${model}] ${done}/${prompts.length}`)
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  return { date: Date.now(), answers }
}

function loadModelData (id) {
  const file = path.join(dataFolder, `${id}.json`)
  const meta = metadata[id] || { displayname: id, creator: '-', info: '-', dataset: 'Undisclosed', icon: `${id}.svg` }
  const data = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : { model: {}, score: [0, 0], surveys: [] }
  data.model = { name: id, ...meta }
  return { file, data }
}

async function runModel (model, surveys, concurrency) {
  const id = model.split('/').pop()
  for (let s = 0; s < surveys; s++) {
    console.log(`[${model}] survey ${s + 1}/${surveys}`)
    const survey = await runSurvey(model, concurrency)
    const { file, data } = loadModelData(id)
    data.surveys.push(survey)
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
    console.log(`[${model}] saved survey to ${file}`)
  }
}

async function main () {
  const { models, surveys, concurrency } = parseArgs(process.argv.slice(2))
  if (!models.length) {
    console.error('usage: node generateDataPi.js <provider/model> [...] [--surveys N] [--concurrency N]')
    process.exit(1)
  }
  const results = await Promise.allSettled(models.map(m => runModel(m, surveys, concurrency)))
  results.forEach((r, i) => {
    if (r.status === 'rejected') console.error(`FAILED ${models[i]}: ${r.reason.message}`)
  })
  calcScore()
}

main()
