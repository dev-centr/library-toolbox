/// The `libtoolbox` command: a thin client of the engine. Help text lives in help.sdl only.
module libtoolbox.cli;

import std.array : join;
import std.conv : to;
import std.file : exists, readText;
import std.json;
import std.path : buildPath;
import std.process : Config, spawnProcess;
import std.stdio : File, stderr, stdin, stdout, writeln, writefln;
import std.string : leftJustify;

import libtoolbox.engine : Engine, serve;
import libtoolbox.httpd : call, Response;
import libtoolbox.paths;
import libtoolbox.version_;

/// A bad command line (exit code 2).
class UsageException : Exception
{
	this(string m)
	{
		super(m);
	}
}

/// The engine could not be reached or started (exit code 3).
class EngineUnavailable : Exception
{
	this(string m)
	{
		super(m);
	}
}

private struct Opts
{
	string[] positional;
	string ecosystem;
	string collection;
	string q;
	bool saved;
	bool json;
	bool listen;
}

private Opts parseOpts(string[] args)
{
	Opts o;
	for (size_t i = 0; i < args.length; i++)
	{
		auto a = args[i];
		string next(string flag)
		{
			if (i + 1 >= args.length)
				throw new UsageException(flag ~ " needs a value");
			return args[++i];
		}

		switch (a)
		{
		case "--ecosystem":
			o.ecosystem = next(a);
			break;
		case "--collection":
			o.collection = next(a);
			break;
		case "-q":
		case "--query":
			o.q = next(a);
			break;
		case "--saved":
			o.saved = true;
			break;
		case "-json":
		case "--json":
			o.json = true;
			break;
		case "-listen":
		case "--listen":
			o.listen = true;
			break;
		default:
			if (a.length > 1 && a[0] == '-')
				throw new UsageException("unknown option " ~ a ~ ". Run `libtoolbox ?` for the options.");
			o.positional ~= a;
		}
	}
	return o;
}

/// Run the command. Returns the process exit code.
int run(string[] args)
{
	auto rest = args.length > 1 ? args[1 .. $] : [];
	if (!rest.length)
		throw new UsageException("a command is needed. Run `libtoolbox ?` to see them.");
	if (rest[0] == "--version" || rest[0] == "-version")
	{
		writeln(appName, " ", appVersion);
		return 0;
	}
	auto cmd = rest[0];
	auto o = parseOpts(rest[1 .. $]);
	switch (cmd)
	{
	case "engine":
		return engineCmd(o);
	case "list":
		return list(o);
	case "show":
		if (o.positional.length != 1)
			throw new UsageException("show needs one library id, for example `libtoolbox show scrollama`");
		return show(o);
	case "save":
	case "unsave":
		if (o.positional.length != 1)
			throw new UsageException(cmd ~ " needs one library id");
		return saveCmd(cmd, o);
	case "sync":
		return sync(o);
	default:
		throw new UsageException("unknown command " ~ cmd ~ ". Run `libtoolbox ?` to see the commands.");
	}
}

private bool engineUp()
{
	try
		return call(httpPort(), "GET", "/v1/engine").status == 200;
	catch (Exception)
		return false;
}

/// Start `exe engine run` detached from this process, with no console window and no inherited handles,
/// so a caller that waits for this command's output pipe is not held open by the engine.
private void spawnDetachedEngine(string exe)
{
	version (Windows)
	{
		import core.sys.windows.winbase : CloseHandle, CreateProcessW, PROCESS_INFORMATION, STARTUPINFOW;
		import core.sys.windows.windef : DWORD, FALSE;
		import std.utf : toUTF16z;

		enum DWORD createNoWindow = 0x08000000;
		enum DWORD detachedProcess = 0x00000008;
		enum DWORD newProcessGroup = 0x00000200;
		enum DWORD breakawayFromJob = 0x01000000;
		auto cmdline = ("\"" ~ exe ~ "\" engine run").to!wstring ~ "\0"w;
		STARTUPINFOW si;
		si.cb = STARTUPINFOW.sizeof;
		PROCESS_INFORMATION pi;
		auto flags = createNoWindow | detachedProcess | newProcessGroup;
		auto ok = CreateProcessW(null, cast(wchar*) cmdline.ptr, null, null, FALSE, flags | breakawayFromJob,
				null, null, &si, &pi);
		if (!ok) // a job that forbids breakaway: retry inside it
			ok = CreateProcessW(null, cast(wchar*) cmdline.ptr, null, null, FALSE, flags, null, null, &si, &pi);
		if (!ok)
			throw new EngineUnavailable("could not start " ~ exe);
		CloseHandle(pi.hThread);
		CloseHandle(pi.hProcess);
	}
	else
	{
		auto sink = File("/dev/null", "w+");
		spawnProcess([exe, "engine", "run"], sink, sink, sink, null, Config.detached);
	}
}

private void ensureEngine()
{
	import core.thread : Thread;
	import core.time : msecs;
	import std.file : thisExePath;

	if (engineUp())
		return;
	spawnDetachedEngine(thisExePath());
	foreach (_; 0 .. 40)
	{
		Thread.sleep(150.msecs);
		if (engineUp())
			return;
	}
	throw new EngineUnavailable("the engine did not start. Run `libtoolbox engine run` in a terminal to see why.");
}
private JSONValue api(string method, string path, string body_ = "")
{
	ensureEngine();
	auto r = call(httpPort(), method, path, body_);
	auto j = parseJSON(r.body_);
	if (r.status != 200)
	{
		auto m = "error" in j ? j["error"]["message"].str : "the engine answered HTTP " ~ r.status.to!string;
		throw new UsageException(m);
	}
	return j;
}

private int engineCmd(Opts o)
{
	if (!o.positional.length)
		throw new UsageException("engine needs run, status, or stop");
	switch (o.positional[0])
	{
	case "run":
		auto port = httpPort();
		if (engineUp())
		{
			writeln("The engine is already running on 127.0.0.1:", port, ".");
			return 0;
		}
		writeln(appName, " engine on 127.0.0.1:", port, ". Press Ctrl+C to stop it.");
		serve(new Engine(port), port);
		return 0;
	case "status":
		if (!engineUp())
		{
			writeln("The engine is not running. `libtoolbox engine run` starts it; any other command starts it for you.");
			return 1;
		}
		auto j = parseJSON(call(httpPort(), "GET", "/v1/engine").body_);
		if (o.json)
			writeln(j.toPrettyString);
		else
			writefln("%s %s is running (pid %s) on 127.0.0.1:%s with %s libraries.", j["name"].str,
					j["version"].str, j["pid"], j["port"], j["libraries"]);
		return 0;
	case "stop":
		if (!engineUp())
		{
			writeln("The engine is not running.");
			return 0;
		}
		call(httpPort(), "POST", "/v1/engine/stop", "{}");
		writeln("The engine is stopping.");
		return 0;
	default:
		throw new UsageException("engine needs run, status, or stop");
	}
}

private string enc(string s)
{
	import std.uri : encodeComponent;

	return encodeComponent(s);
}

private int list(Opts o)
{
	auto path = "/v1/libraries?ecosystem=" ~ enc(o.ecosystem) ~ "&collection=" ~ enc(o.collection)
		~ "&q=" ~ enc(o.q) ~ (o.saved ? "&saved=true" : "");
	auto j = api("GET", path);
	if (o.json)
	{
		writeln(j.toPrettyString);
		return 0;
	}
	auto libs = j["libraries"].array;
	if (!libs.length)
	{
		writeln("No libraries match.");
		return 0;
	}
	foreach (l; libs)
		writeln(l["id"].str.leftJustify(18), (l["saved"].boolean ? "* " : "  "), l["summary"].str);
	writeln("\n", libs.length, " libraries. `libtoolbox show <id>` opens one. * marks a library in My toolbox.");
	return 0;
}

private int show(Opts o)
{
	auto j = api("GET", "/v1/libraries/" ~ enc(o.positional[0]));
	if (o.json)
	{
		writeln(j.toPrettyString);
		return 0;
	}
	writeln(j["name"].str, "  (", j["id"].str, ")");
	writeln(j["summary"].str);
	foreach (k; ["repo", "homepage", "license", "packagehubUrl"])
		if (j[k].str.length)
			writeln(k.leftJustify(14), j[k].str);
	foreach (r; j["registries"].array)
	{
		writeln("\nInstall from ", r["registry"].str, ":");
		foreach (tool, cmd; r["install"].object)
			writeln("  ", cmd.str);
	}
	if (j["related"].array.length)
	{
		writeln("\nRelated:");
		foreach (r; j["related"].array)
			writeln("  ", r["relation"].str.leftJustify(12), r["name"].str,
					r["note"].str.length ? " -- " ~ r["note"].str : "");
	}
	return 0;
}

private int saveCmd(string cmd, Opts o)
{
	auto j = api("POST", "/v1/libraries/" ~ enc(o.positional[0]) ~ "/" ~ cmd, "{}");
	if (o.json)
	{
		writeln(j.toPrettyString);
		return 0;
	}
	if (cmd == "save")
		writeln(j["changed"].boolean ? "Saved to My toolbox: " : "Already in My toolbox: ", o.positional[0]);
	else
		writeln(j["changed"].boolean ? "Removed from My toolbox: " : "Was not in My toolbox: ", o.positional[0]);
	return 0;
}

private int sync(Opts o)
{
	auto j = api("POST", "/v1/sync", "{}");
	writeln("Catalog reloaded: ", j["libraries"], " libraries.");
	foreach (w; j["warnings"].array)
		stderr.writeln("warning: ", w.str);
	return 0;
}