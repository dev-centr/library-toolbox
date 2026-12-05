/// The user's own state: the libraries they saved to "My toolbox".
module libtoolbox.store;

import std.algorithm : canFind, countUntil, remove, sort;
import std.file : exists, mkdirRecurse, readText, rename, write;
import std.json;
import std.path : buildPath;

import libtoolbox.paths : stateDir;

/// Saved library ids, persisted to `<stateDir>/saved.json` (`{"schema":"library-toolbox/saved@1","ids":[...]}`).
final class SavedStore
{
	private string path_;
	private string[] ids_;

	this(string dir = "")
	{
		auto d = dir.length ? dir : stateDir();
		path_ = buildPath(d, "saved.json");
		load();
	}

	string[] ids() const
	{
		return ids_.dup;
	}

	bool has(string id) const
	{
		return ids_.canFind(id);
	}

	/// Returns true when the set changed.
	bool add(string id)
	{
		if (has(id))
			return false;
		ids_ ~= id;
		ids_.sort();
		persist();
		return true;
	}

	/// Returns true when the set changed.
	bool remove_(string id)
	{
		auto i = ids_.countUntil(id);
		if (i < 0)
			return false;
		ids_ = ids_.remove(i);
		persist();
		return true;
	}

	private void load()
	{
		if (!exists(path_))
			return;
		try
		{
			auto j = parseJSON(readText(path_));
			foreach (v; j["ids"].array)
				ids_ ~= v.str;
		}
		catch (Exception)
		{
			ids_ = [];
		}
	}

	private void persist()
	{
		import std.path : dirName;

		mkdirRecurse(dirName(path_));
		JSONValue[] a;
		foreach (i; ids_)
			a ~= JSONValue(i);
		JSONValue j = JSONValue.emptyObject;
		j["schema"] = "library-toolbox/saved@1";
		j["ids"] = JSONValue(a);
		auto tmp = path_ ~ ".tmp";
		write(tmp, j.toPrettyString ~ "\n");
		rename(tmp, path_);
	}
}

unittest
{
	import std.file : rmdirRecurse, tempDir;
	import std.path : buildPath;
	import std.uuid : randomUUID;

	auto d = buildPath(tempDir, "libtoolbox-test-" ~ randomUUID().toString);
	scope (exit)
		if (exists(d))
			rmdirRecurse(d);
	auto s = new SavedStore(d);
	assert(s.add("b"));
	assert(s.add("a"));
	assert(!s.add("a"));
	assert(s.ids == ["a", "b"]);
	auto again = new SavedStore(d);
	assert(again.ids == ["a", "b"]);
	assert(again.remove_("a"));
	assert(!again.remove_("a"));
	assert(new SavedStore(d).ids == ["b"]);
}