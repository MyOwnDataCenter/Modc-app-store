#!/usr/bin/env node
// Checks every app in the Modc App Store: node scripts/validate.mjs [--warnings] [--strict] [--root DIR]
//
// Based on the official App Store's checks, plus the rules for community submissions (see
// CONTRIBUTING.md): images pinned to a version, no access to the container engine, a written reason for
// any other extra access, and who submitted it.
//
// An app is a folder with a docker-compose.yml and an omarchy-app.yml. Errors are things that stop an app
// from installing or showing up properly, and they fail the run. Warnings are things worth a look; they
// are counted, and listed with --warnings. --strict turns warnings into failures too.
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parse} from 'yaml'

const rootFlag = process.argv.indexOf('--root')
const root = rootFlag > 0 ? process.argv[rootFlag + 1] : join(dirname(fileURLToPath(import.meta.url)), '..')
const showAll = process.argv.includes('--warnings')
const strict = process.argv.includes('--strict')
const onGitHub = process.env.GITHUB_ACTIONS === 'true'

// The categories the store uses today. A new one is allowed; it just gets a warning so it is a choice.
const CATEGORIES = new Set(['files', 'media', 'developer', 'networking', 'social', 'ai', 'automation', 'finance', 'gaming', 'photography', 'crypto'])

const errors = []
const warnings = new Map() // kind -> [message]
const error = (app, file, message) => errors.push({app, file, message})
const warn = (kind, app, message) => warnings.set(kind, [...(warnings.get(kind) ?? []), `${app}: ${message}`])

function load(app, file) {
	const path = join(root, app, file)
	if (!existsSync(path)) return error(app, file, `${file} is missing`)
	try {
		const doc = parse(readFileSync(path, 'utf8'))
		if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return error(app, file, `${file} should be a set of settings, not ${Array.isArray(doc) ? 'a list' : 'empty'}`)
		return doc
	} catch (e) {
		return error(app, file, `${file} isn't valid YAML: ${String(e.message).split('\n')[0]}`)
	}
}

// "nginx", "nginx:latest" and "ghcr.io/x/y" are not pinned; "nginx:1.27" and "x@sha256:..." are.
function unpinned(image) {
	if (typeof image !== 'string' || image.includes('${') || image.includes('@sha256:')) return false
	const last = image.slice(image.lastIndexOf('/') + 1)
	const tag = last.includes(':') ? last.slice(last.indexOf(':') + 1) : ''
	return tag === '' || tag === 'latest'
}

const text = (v) => typeof v === 'string' && v.trim() !== ''
const apps = readdirSync(root)
	.filter((n) => !n.startsWith('.') && n !== 'node_modules' && statSync(join(root, n)).isDirectory())
	.filter((n) => existsSync(join(root, n, 'docker-compose.yml')) || existsSync(join(root, n, 'omarchy-app.yml')))
	.sort()
const names = new Map()
const ports = new Map()

for (const app of apps) {
	const compose = load(app, 'docker-compose.yml')
	const listing = load(app, 'omarchy-app.yml')
	const services = compose && typeof compose.services === 'object' && compose.services ? compose.services : null
	if (compose && (!services || Object.keys(services).length === 0)) error(app, 'docker-compose.yml', 'has no services')
	if (services) {
		const extra = []
		for (const [name, svc] of Object.entries(services)) {
			if (!svc || typeof svc !== 'object') continue
			const c = 'docker-compose.yml'
			if (typeof svc.image !== 'string' || !svc.image.trim()) error(app, c, `${name}: needs an image (building from source isn't supported)`)
			else if (unpinned(svc.image)) error(app, c, `${name}: image ${svc.image} isn't pinned; use a version tag such as :1.4.2 or a @sha256: digest`)
			if (svc.build !== undefined) error(app, c, `${name}: build: isn't supported; publish an image and use image:`)
			const vols = Array.isArray(svc.volumes) ? svc.volumes : []
			for (const v of vols) {
				const src = String(typeof v === 'string' ? v.split(':')[0] : v?.source ?? '')
				if (/docker\.sock|podman\.sock|\$\{?DOCKER_SOCKET/.test(src)) error(app, c, `${name}: mounts the container engine's socket. Apps that manage other containers belong in the official store, not here`)
				else if (src.startsWith('/') && !/^\/dev\/(dri|shm)/.test(src)) extra.push(`${name}: a folder outside the app (${src})`)
			}
			if (svc.privileged === true || svc.privileged === 'true') extra.push(`${name}: privileged`)
			if (svc.network_mode === 'host') extra.push(`${name}: the server's network`)
			if (svc.pid === 'host' || svc.ipc === 'host') extra.push(`${name}: the server's processes`)
			if (Array.isArray(svc.cap_add) && svc.cap_add.length) extra.push(`${name}: extra permissions (${svc.cap_add.join(', ')})`)
			if (Array.isArray(svc.devices) && svc.devices.length) extra.push(`${name}: devices`)
			if (Array.isArray(svc.security_opt) && svc.security_opt.some((o) => /unconfined|disable/.test(String(o)))) extra.push(`${name}: turns container confinement off`)
		}
		const listing0 = existsSync(join(root, app, 'omarchy-app.yml')) ? (() => { try { return parse(readFileSync(join(root, app, 'omarchy-app.yml'), 'utf8')) } catch { return null } })() : null
		if (extra.length && !text(listing0?.extraAccess)) error(app, 'omarchy-app.yml', `asks for extra access (${extra.join('; ')}). Say why in extraAccess: so people can decide`)
	}

	if (listing) {
		const f = 'omarchy-app.yml'
		if (listing.manifestVersion !== 1) error(app, f, `manifestVersion should be 1, not ${JSON.stringify(listing.manifestVersion)}`)
		if (listing.id !== app) error(app, f, `id is ${JSON.stringify(listing.id)} but the folder is ${app}; they must match`)
		for (const key of ['name', 'tagline', 'description', 'category', 'icon']) if (!text(listing[key])) error(app, f, `${key} is missing`)
		if (!Number.isInteger(listing.port) || listing.port < 1 || listing.port > 65535) error(app, f, `port should be a number from 1 to 65535, not ${JSON.stringify(listing.port)}`)
		// path is optional: My Own Data Center opens the front page when it's left out.
		if (listing.path !== undefined && typeof listing.path !== 'string') error(app, f, `path should be text, not ${JSON.stringify(listing.path)}`)

		// An older-style app names its web port in an app_proxy service instead; My Own Data Center reads that too.
		if (listing.web === undefined && !(services && 'app_proxy' in services)) warn('no-web', app, 'has no web: block, so My Own Data Center cannot put its sign-in in front of the app')
		else if (listing.web === undefined) {
			// covered by app_proxy above
		} else if (!text(listing.web?.service) || !Number.isInteger(listing.web?.port)) error(app, f, 'web: needs a service name and a port number')
		else if (services && !(listing.web.service in services)) error(app, f, `web.service is ${JSON.stringify(listing.web.service)}, which is not a service in docker-compose.yml (${Object.keys(services).join(', ')})`)

		// ---- submission rules ----
		for (const key of ['developer', 'website', 'repo', 'submitter']) if (!text(listing[key])) error(app, f, `${key} is missing (see CONTRIBUTING.md)`)
		// license is optional so existing listings keep working; when present it must name the app's license.
		if (listing.license !== undefined && !text(listing.license)) error(app, f, `license should be the app's license as text, such as MIT, not ${JSON.stringify(listing.license)}`)
		for (const key of ['website', 'repo']) if (text(listing[key]) && !/^https:\/\//.test(listing[key])) error(app, f, `${key} should be an https:// address`)
		if (text(listing.icon) && !/^https:\/\//.test(listing.icon)) error(app, f, 'icon should be an https:// address')
		if (Number.isInteger(listing.port)) {
			if (listing.port < 1024) error(app, f, `port ${listing.port} is below 1024; pick one from 1024 to 65535`)
			ports.set(listing.port, [...(ports.get(listing.port) ?? []), app])
		}
		if (text(listing.category) && !CATEGORIES.has(listing.category)) warn('category', app, `category ${JSON.stringify(listing.category)} is not one the store uses yet`)
		if (text(listing.icon) && !/^https:\/\//.test(listing.icon)) warn('icon', app, `icon is not an https:// address: ${listing.icon}`)
		if (text(listing.name)) {
			const key = listing.name.trim().toLowerCase()
			names.set(key, [...(names.get(key) ?? []), app])
		}
	}

	if (services)
		for (const [service, def] of Object.entries(services)) {
			if (service === 'app_proxy') continue // a placeholder for the web port: it has no image of its own
			if (def?.image === undefined && def?.build === undefined && def?.extends === undefined) error(app, 'docker-compose.yml', `service ${service} has no image`)
			else if (unpinned(def.image)) warn('image', app, `${service} uses ${def.image}, which is not a fixed version`)
		}
}
for (const [name, list] of names) if (list.length > 1) warn('same-name', list.join(', '), `share the name ${JSON.stringify(name)}`)
for (const [port, list] of ports) if (list.length > 1) error(list.join(', '), 'omarchy-app.yml', `share port ${port}; each app needs its own`)

// --official DIR: a copy of the official App Store. An app here may not reuse one of its ids or ports.
const officialFlag = process.argv.indexOf('--official')
if (officialFlag > 0) {
	const off = process.argv[officialFlag + 1]
	const taken = new Map()
	for (const n of readdirSync(off)) {
		const file = join(off, n, 'omarchy-app.yml')
		if (!existsSync(file)) continue
		try {
			const l = parse(readFileSync(file, 'utf8'))
			if (Number.isInteger(l?.port)) taken.set(l.port, n)
		} catch {
			// the official store checks its own listings
		}
	}
	for (const app of apps) {
		if (existsSync(join(off, app, 'omarchy-app.yml'))) error(app, 'omarchy-app.yml', `id ${app} is already an app in the official store; pick another id`)
		for (const [port, list] of ports) if (list.includes(app) && taken.has(port)) error(app, 'omarchy-app.yml', `port ${port} is already used by ${taken.get(port)} in the official store; pick another`)
	}
}

for (const e of errors) console.log(onGitHub ? `::error file=${e.app}/${e.file}::${e.message}` : `error   ${e.app}/${e.file}: ${e.message}`)
const labels = {
	image: 'images that are not a fixed version',
	'no-web': 'listings without a web: block',
	category: 'listings in an unknown category',
	icon: 'icons that are not https://',
	'same-name': 'listings that share a name',
}
for (const [kind, list] of warnings) {
	console.log(`warning ${list.length} ${labels[kind] ?? kind}${showAll || list.length <= 3 ? '' : ` (--warnings lists them; first: ${list[0]})`}`)
	if (showAll || list.length <= 3) for (const w of list) console.log(`          ${w}`)
}
const count = [...warnings.values()].reduce((n, l) => n + l.length, 0)
console.log(`\n${apps.length} apps checked: ${errors.length} error${errors.length === 1 ? '' : 's'}, ${count} warning${count === 1 ? '' : 's'}`)
process.exit(errors.length || (strict && count) ? 1 : 0)
