/// Catalog providers: the seed catalog bundled into the engine, user catalog files, and (later) PackageHub.
module libtoolbox.catalog;

import std.algorithm : canFind, sort;
import std.array : array;
import std.file : DirEntry, dirEntries, exists, isDir, readText, SpanMode;
import std.path : buildPath;
import std.string : toLower;

import kdl : KdlDocument, KdlNode, KdlValue, KdlValueKind, parseKdl;

import libtoolbox.model;
import libtoolbox.paths : stateDir;

/// The built-in provider: authored KDL compiled into the engine so a fresh install works offline.
private immutable string seedKdl = import("seed.kdl");

/// Everything the engine can show, merged from providers (later providers win by id).
struct Catalog
{
	Ecosystem[] ecosystems;
	Collection[] collections;
	Library[] libraries;
	string[] warnings;

	/// The library with this id, or null.
	const(Library)* find(string id) const
	{
		foreach (ref l; libraries)
			if (l.id == id)
				return &l;
		return null;
	}

	/// Filter by ecosystem, collection, tag, and free text (name, summary, tags). Empty means any.
	Library[] search(string ecosystem, string collection, string tag, string q)
	{
		Library[] out_;
		auto needle = q.toLower;
		foreach (ref l; libraries)
		{
			if (ecosystem.length && l.ecosystem != ecosystem)
				continue;
			if (collection.length && !l.collections.canFind(collection))
				continue;
			if (tag.length && !l.tags.canFind(tag))
				continue;
			if (needle.length)
			{
				auto hay = (l.name ~ "\n" ~ l.summary ~ "\n" ~ l.id ~ "\n").toLower;
				foreach (t; l.tags)
					hay ~= t.toLower ~ "\n";
				if (!hay.canFind(needle))
					continue;
			}
			out_ ~= l;
		}
		out_.sort!((a, b) => a.name.toLower < b.name.toLower);
		return out_;
	}
}

private string valueString(const KdlValue v)
{
	if (v.kind == KdlValueKind.string_)
		return v.asString;
	return v.toString();
}

private string firstValue(const ref KdlNode t)
{
	return t.arguments.length ? valueString(t.arguments[0]) : "";
}

private string attr(const ref KdlNode t, string name, string def = "")
{
	auto p = t.property(name);
	if (p !is null)
		return valueString(p.value);
	return def;
}

private string[] splitList(string s)
{
	import std.array : split;
	import std.string : strip;

	string[] o;
	foreach (p; s.split(","))
		if (p.strip.length)
			o ~= p.strip;
	return o;
}

private Link parseLink(const ref KdlNode t)
{
	return Link(t.arguments.length > 0 ? valueString(t.arguments[0]) : "",
			t.arguments.length > 1 ? valueString(t.arguments[1]) : "");
}

/// Parse a demo-run node: properties kind, fetch, repo, ref, create, dir, serve, open; children install and run.
private DemoRun parseDemoRun(const ref KdlNode t)
{
	DemoRun d;
	d.present = true;
	d.kind = attr(t, "kind", "component");
	d.fetch = attr(t, "fetch", "git");
	d.repo = attr(t, "repo");
	d.ref_ = attr(t, "ref");
	d.create = attr(t, "create");
	d.dir = attr(t, "dir");
	d.serve = attr(t, "serve");
	d.openPath = attr(t, "open");
	foreach (k; t.children)
	{
		if (k.name == "install")
			d.install ~= firstValue(k);
		else if (k.name == "run")
			d.run = firstValue(k);
	}
	return d;
}

/// Parse a demo-view node: properties ecosystem, repo, ref; children install, build, script, module, style.
private DemoView parseDemoView(const ref KdlNode t)
{
	DemoView d;
	d.present = true;
	d.ecosystem = attr(t, "ecosystem", "web-components");
	d.repo = attr(t, "repo");
	d.ref_ = attr(t, "ref");
	foreach (k; t.children)
	{
		if (k.name == "install")
			d.install ~= firstValue(k);
		else if (k.name == "build")
			d.build ~= firstValue(k);
		else if (k.name == "script")
			d.scripts ~= firstValue(k);
		else if (k.name == "module")
			d.modules ~= firstValue(k);
		else if (k.name == "style")
			d.styles ~= firstValue(k);
	}
	return d;
}
/// Parse one KDL catalog document. Unknown nodes are ignored so a newer file still loads.
Catalog parseCatalog(string text, string provider, string filename = "catalog.kdl")
{
	Catalog c;
	KdlDocument root;
	try
		root = parseKdl(text);
	catch (Exception e)
	{
		c.warnings ~= filename ~ ": " ~ e.msg;
		return c;
	}
	foreach (t; root.nodes)
	{
		switch (t.name)
		{
		case "ecosystem":
			Ecosystem e;
			e.id = firstValue(t);
			e.name = attr(t, "name", e.id);
			foreach (k; t.children)
				if (k.name == "summary")
					e.summary = firstValue(k);
			c.ecosystems ~= e;
			break;
		case "collection":
			Collection co;
			co.id = firstValue(t);
			co.ecosystem = attr(t, "ecosystem");
			co.name = attr(t, "name", co.id);
			foreach (k; t.children)
				if (k.name == "summary")
					co.summary = firstValue(k);
			c.collections ~= co;
			break;
		case "library":
			Library l;
			l.id = firstValue(t);
			l.name = attr(t, "name", l.id);
			l.ecosystem = attr(t, "ecosystem");
			l.collections = splitList(attr(t, "collections"));
			l.provider = provider;
			foreach (k; t.children)
			{
				switch (k.name)
				{
				case "summary":
					l.summary = firstValue(k);
					break;
				case "description":
					l.description = firstValue(k);
					break;
				case "icon":
					l.icon = firstValue(k);
					break;
				case "repo":
					l.repo = firstValue(k);
					break;
				case "homepage":
					l.homepage = firstValue(k);
					break;
				case "license":
					l.license = firstValue(k);
					break;
				case "packagehub":
					l.packagehubUrl = firstValue(k);
					break;
				case "tag":
					foreach (v; k.arguments)
						l.tags ~= valueString(v);
					break;
				case "registry":
					l.registries ~= RegistryRef(firstValue(k), attr(k, "name"), "");
					break;
				case "demo":
					l.demos ~= parseLink(k);
					break;
				case "screenshot":
					l.screenshots ~= parseLink(k);
					break;
				case "example":
					l.examples ~= parseLink(k);
					break;
				case "demo-run":
					l.demoRun = parseDemoRun(k);
					break;
				case "demo-view":
					l.demoView = parseDemoView(k);
					break;
				case "related":
					l.related ~= Related(firstValue(k), attr(k, "relation", "companion"), attr(k, "note"));
					break;
				default:
					break;
				}
			}
			if (!l.id.length)
				c.warnings ~= filename ~ ": a library has no id";
			else
				c.libraries ~= l;
			break;
		default:
			break;
		}
	}
	return c;
}

/// Add `from` to `into`; an entry with an existing id replaces the earlier one.
void merge(ref Catalog into, Catalog from)
{
	foreach (e; from.ecosystems)
		upsert(into.ecosystems, e);
	foreach (c; from.collections)
		upsert(into.collections, c);
	foreach (l; from.libraries)
		upsert(into.libraries, l);
	into.warnings ~= from.warnings;
}

private void upsert(T)(ref T[] list, T item)
{
	foreach (ref x; list)
		if (x.id == item.id)
		{
			x = item;
			return;
		}
	list ~= item;
}

/// The bundled seed catalog.
Catalog seedCatalog()
{
	return parseCatalog(seedKdl, "seed", "catalog/seed.kdl");
}

/// Seed plus every `*.kdl` under `<stateDir>/catalogs/` (user-authored or cached provider output).
Catalog loadAll(string dir = "")
{
	auto c = seedCatalog();
	auto d = dir.length ? dir : buildPath(stateDir(), "catalogs");
	if (exists(d) && isDir(d))
	{
		string[] files;
		foreach (DirEntry e; dirEntries(d, "*.kdl", SpanMode.shallow))
			files ~= e.name;
		files.sort();
		foreach (f; files)
			merge(c, parseCatalog(readText(f), "user", f));
	}
	return c;
}

unittest
{
	auto c = parseCatalog(`
ecosystem "web" name="Web" {
	summary "JS and TS"
}
collection "text" ecosystem="web" name="Text"
library "a" name="Alpha" ecosystem="web" collections="text" {
	summary "first"
	tag "layout" "text"
	registry "npm" name="alpha"
	related "b" relation="alternative"
}
library "b" name="Beta" ecosystem="web" {
	summary "second"
}
`, "test");
	assert(c.warnings.length == 0, c.warnings.length ? c.warnings[0] : "");
	assert(c.libraries.length == 2);
	assert(c.find("a") !is null && c.find("a").registries[0].name == "alpha");
	assert(c.search("web", "text", "", "").length == 1);
	assert(c.search("", "", "layout", "").length == 1);
	assert(c.search("", "", "", "BETA").length == 1);
	auto extra = parseCatalog(`library "a" name="Alpha 2" ecosystem="web"`, "user");
	merge(c, extra);
	assert(c.libraries.length == 2 && c.find("a").name == "Alpha 2");
}

unittest
{
	auto bad = parseCatalog(`library "a" {`, "test");
	assert(bad.warnings.length == 1);
	auto seed = seedCatalog();
	assert(seed.warnings.length == 0);
	assert(seed.libraries.length >= 3);
	// every related id in the seed resolves
	foreach (l; seed.libraries)
		foreach (r; l.related)
			assert(seed.find(r.id) !is null, l.id ~ " relates to unknown " ~ r.id);
}