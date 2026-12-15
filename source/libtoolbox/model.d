/// The catalog data model and its JSON shape (see docs: api-v1).
module libtoolbox.model;

import std.json;

/// A labelled link (demo, screenshot, example site).
struct Link
{
	string label;
	string url;
}

/// Where a library is published. `registry` is npm, pypi, crates, dub, nuget, and so on.
struct RegistryRef
{
	string registry;
	string name;
	string version_; /// filled by live enrichment; empty in authored data
}

/// A directed relation to another library id.
struct Related
{
	string id;
	string relation; /// wraps, wrapped-by, alternative, companion, successor
	string note;
}

/// How to run a library's demo or example locally (catalog tag demo-run).
struct DemoRun
{
	bool present;
	string kind = "component"; /// only "component" runs in Library Toolbox
	string fetch = "git"; /// git (pinned commit) or npm-create
	string repo;
	string ref_; /// pinned commit id
	string create; /// npm-create command
	string dir; /// working folder inside the fetched source
	string[] install;
	string run; /// dev command; {port} is replaced with a free loopback port
	string serve; /// folder of plain files the engine serves itself instead of a run command
	string openPath; /// path to open, default /
}

/// How to prepare the in-app demo view for a component library (catalog tag demo-view).
struct DemoView
{
	bool present;
	string ecosystem; /// web-components or dui
	string repo;
	string ref_; /// pinned commit id
	string[] install;
	string[] build;
	string[] scripts; /// built classic scripts, relative to the source root
	string[] modules; /// built ES modules, relative to the source root
	string[] styles; /// stylesheets, relative to the source root
}

/// One library card and its details page.
struct Library
{
	string id;
	string name;
	string summary;
	string description;
	string ecosystem;
	string icon;
	string repo;
	string homepage;
	string license;
	string packagehubUrl;
	string provider; /// which provider supplied this entry
	string[] collections;
	string[] tags;
	RegistryRef[] registries;
	Link[] demos;
	Link[] screenshots;
	Link[] examples;
	Related[] related;
	DemoRun demoRun;
	DemoView demoView;
}

/// An ecosystem groups libraries by the kind of developer work (web JS/TS, D, Rust, ...).
struct Ecosystem
{
	string id;
	string name;
	string summary;
}

/// A named shelf inside an ecosystem (text layout, scrollytelling, ...).
struct Collection
{
	string id;
	string ecosystem;
	string name;
	string summary;
}

private JSONValue strArray(const string[] a)
{
	JSONValue[] o;
	foreach (s; a)
		o ~= JSONValue(s);
	return JSONValue(o);
}

private JSONValue linkArray(const Link[] a)
{
	JSONValue[] o;
	foreach (l; a)
		o ~= JSONValue(["label": l.label, "url": l.url]);
	return JSONValue(o);
}

/// The compact shape used on cards and in lists.
JSONValue cardJson(const Library l, bool saved)
{
	JSONValue j = JSONValue.emptyObject;
	j["id"] = l.id;
	j["name"] = l.name;
	j["summary"] = l.summary;
	j["ecosystem"] = l.ecosystem;
	j["icon"] = l.icon;
	j["collections"] = strArray(l.collections);
	j["tags"] = strArray(l.tags);
	JSONValue[] regs;
	foreach (r; l.registries)
		regs ~= JSONValue(["registry": r.registry, "name": r.name]);
	j["registries"] = JSONValue(regs);
	j["saved"] = saved;
	return j;
}

/// The full shape used on the details page. `resolve` maps a related id to its name (empty if unknown).
JSONValue detailJson(const Library l, bool saved, scope string delegate(string) resolve)
{
	auto j = cardJson(l, saved);
	j["description"] = l.description;
	j["repo"] = l.repo;
	j["homepage"] = l.homepage;
	j["license"] = l.license;
	j["packagehubUrl"] = l.packagehubUrl;
	j["provider"] = l.provider;
	j["demos"] = linkArray(l.demos);
	j["screenshots"] = linkArray(l.screenshots);
	j["examples"] = linkArray(l.examples);
	if (l.demoRun.present)
	{
		import libtoolbox.demo : validateDemo;

		JSONValue o = JSONValue.emptyObject;
		o["kind"] = l.demoRun.kind;
		o["fetch"] = l.demoRun.fetch;
		auto why = validateDemo(l.demoRun);
		o["runnable"] = why.length == 0;
		o["reason"] = why;
		j["demoRun"] = o;
	}
	else
		j["demoRun"] = JSONValue(null);
	if (l.demoView.present)
	{
		import libtoolbox.demoview : validateView;

		JSONValue o = JSONValue.emptyObject;
		o["ecosystem"] = l.demoView.ecosystem;
		auto why = validateView(l.demoView);
		o["available"] = why.length == 0;
		o["reason"] = why;
		j["demoView"] = o;
	}
	else
		j["demoView"] = JSONValue(null);
	JSONValue[] rel;
	foreach (r; l.related)
	{
		JSONValue o = JSONValue.emptyObject;
		o["id"] = r.id;
		o["relation"] = r.relation;
		o["note"] = r.note;
		auto n = resolve(r.id);
		o["name"] = n.length ? n : r.id;
		o["known"] = n.length > 0;
		rel ~= o;
	}
	j["related"] = JSONValue(rel);
	JSONValue[] regs;
	foreach (r; l.registries)
	{
		JSONValue o = JSONValue.emptyObject;
		o["registry"] = r.registry;
		o["name"] = r.name;
		o["version"] = r.version_;
		o["install"] = installCommands(r);
		regs ~= o;
	}
	j["registries"] = JSONValue(regs);
	return j;
}

/// Copyable install commands for one registry reference. Each key is a tool.
JSONValue installCommands(const RegistryRef r)
{
	JSONValue o = JSONValue.emptyObject;
	switch (r.registry)
	{
	case "npm":
		o["npm"] = "npm install " ~ r.name;
		o["pnpm"] = "pnpm add " ~ r.name;
		o["yarn"] = "yarn add " ~ r.name;
		o["bun"] = "bun add " ~ r.name;
		break;
	case "pypi":
		o["pip"] = "pip install " ~ r.name;
		o["uv"] = "uv add " ~ r.name;
		break;
	case "crates":
		o["cargo"] = "cargo add " ~ r.name;
		break;
	case "dub":
		o["dub"] = "dub add " ~ r.name;
		break;
	case "nuget":
		o["dotnet"] = "dotnet add package " ~ r.name;
		break;
	default:
		break;
	}
	return o;
}

unittest
{
	auto r = RegistryRef("npm", "left-pad", "");
	auto j = installCommands(r);
	assert(j["pnpm"].str == "pnpm add left-pad");
	assert(installCommands(RegistryRef("unknown", "x", "")).object.length == 0);
}