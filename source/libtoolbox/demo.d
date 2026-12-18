/// Local demo runner: fetch a library's declared demo or example into a sandbox folder,
/// install it, run it on a free loopback port, and stop or remove it. Nothing runs unless a
/// client asks with an explicit confirmation, and only commands declared in catalog data run.
module libtoolbox.demo;

import core.sync.mutex : Mutex;
import core.thread : Thread;
import core.time : dur, MonoTime;
import std.algorithm : canFind, startsWith;
import std.array : join;
import std.conv : to;
import std.datetime : Clock;
import std.file;
import std.json;
import std.path : buildPath, dirSeparator, baseName;
import std.process : Config, Pid, spawnProcess, environment, wait, tryWait;
alias tryWaitPid = tryWait;
import std.socket;
import std.stdio : File;
import std.string : strip, toLower, indexOf, replace, split, splitLines;

import libtoolbox.model : DemoRun;
import libtoolbox.paths : stateDir;

/// Programs a catalog demo may run. Anything else is refused before it starts.
immutable string[] allowedPrograms = [
	"npm", "npx", "pnpm", "yarn", "bun", "bunx", "node", "deno", "dub", "cargo", "python", "python3", "uv"
];

/// Characters that could act as shell syntax. Commands never go through a shell on purpose,
/// but Windows .cmd shims (npm.cmd) are run by cmd.exe, which would still read them.
private bool hasShellChars(string s)
{
	foreach (c; s)
		if (c == '&' || c == '|' || c == ';' || c == '<' || c == '>' || c == '^' || c == '%'
				|| c == '$' || c == '\x60' || c == '"' || c == '\'' || c == '\n' || c == '\r'
				|| c == '(' || c == ')')
			return true;
	return false;
}

private bool isHex(string s)
{
	if (s.length < 7 || s.length > 40)
		return false;
	foreach (c; s)
		if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')))
			return false;
	return true;
}

/// Library ids used in paths must be plain slugs.
bool validLibraryId(string id)
{
	if (!id.length || id.length > 80)
		return false;
	foreach (c; id)
		if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-'
				|| c == '_' || c == '.' || c == ':'))
			return false;
	return id != "." && id != "..";
}

private bool safeRelDir(string d)
{
	if (!d.length)
		return true;
	if (d[0] == '/' || d[0] == '\\' || d.canFind("..") || d.canFind(':'))
		return false;
	return !hasShellChars(d);
}

private string[] words(string cmd)
{
	string[] o;
	foreach (w; cmd.split())
		o ~= w;
	return o;
}

/// Why this demo cannot run, or empty when it can.
string validateDemo(const DemoRun d)
{
	if (!d.present)
		return "this library has no runnable demo in the catalog";
	if (d.kind != "component")
		return "only component-library demos run here; full apps belong to the App Store";
	if (d.fetch != "git" && d.fetch != "npm-create")
		return "fetch must be git or npm-create";
	if (d.fetch == "git")
	{
		if (!d.repo.startsWith("https://"))
			return "the demo repository must be an https:// URL";
		if (hasShellChars(d.repo))
			return "the demo repository URL has characters that are not allowed";
		if (!isHex(d.ref_))
			return "the demo must be pinned to a commit id (7 to 40 hex digits)";
	}
	else
	{
		auto w = words(d.create);
		if (w.length < 2 || !(w[0] == "npm" || w[0] == "pnpm" || w[0] == "yarn" || w[0] == "bun"))
			return "npm-create needs a create command such as: npm create vite@5.4.0 . -- --template vanilla";
		if (hasShellChars(d.create))
			return "the create command has shell characters that are not allowed";
	}
	if (!safeRelDir(d.dir))
		return "dir must be a relative folder inside the sandbox";
	foreach (cmd; d.install ~ [d.run])
	{
		if (!cmd.strip.length)
			continue;
		auto w = words(cmd);
		if (!allowedPrograms.canFind(w[0]))
			return "program " ~ w[0] ~ " is not allowed for demos";
		if (hasShellChars(cmd.replace("{port}", "")))
			return "a demo command has shell characters that are not allowed";
	}
	if (!d.run.strip.length && !d.serve.length)
		return "the demo declares neither a run command nor a folder to serve";
	if (!safeRelDir(d.serve))
		return "serve must be a relative folder inside the sandbox";
	return "";
}

private File devNull()
{
	version (Windows)
		return File("NUL", "r");
	else
		return File("/dev/null", "r");
}

/// Sandbox root: <state dir>/demos.
string demosDir()
{
	return buildPath(stateDir(), "demos");
}

string sandboxDir(string id)
{
	return buildPath(demosDir(), id.replace(":", "_"));
}

private string srcDir(string id)
{
	return buildPath(sandboxDir(id), "src");
}

/// A free TCP port on 127.0.0.1.
ushort freePort()
{
	auto s = new TcpSocket();
	s.bind(new InternetAddress("127.0.0.1", cast(ushort) 0));
	auto p = (cast(InternetAddress) s.localAddress).port;
	s.close();
	return p;
}

private bool portOpen(ushort port)
{
	try
	{
		auto s = new TcpSocket();
		scope (exit)
			s.close();
		s.connect(new InternetAddress("127.0.0.1", port));
		return true;
	}
	catch (Exception)
		return false;
}

/// The exact commands a start would run, in order, for the confirmation screen.
JSONValue planJson(string id, const DemoRun d)
{
	JSONValue j = JSONValue.emptyObject;
	j["id"] = id;
	auto why = validateDemo(d);
	j["available"] = why.length == 0;
	j["reason"] = why;
	j["sandbox"] = sandboxDir(id);
	j["fetched"] = exists(srcDir(id));
	JSONValue[] steps;
	if (why.length == 0)
	{
		auto src = srcDir(id);
		if (d.fetch == "git")
		{
			steps ~= JSONValue(["cwd": JSONValue(src), "command": JSONValue("git init -q")]);
			steps ~= JSONValue(["cwd": JSONValue(src), "command": JSONValue("git remote add origin " ~ d.repo)]);
			steps ~= JSONValue(["cwd": JSONValue(src), "command": JSONValue("git fetch -q --depth 1 origin " ~ d.ref_)]);
			steps ~= JSONValue(["cwd": JSONValue(src), "command": JSONValue("git checkout -q --detach FETCH_HEAD")]);
		}
		else
			steps ~= JSONValue(["cwd": JSONValue(sandboxDir(id)), "command": JSONValue(d.create)]);
		auto work = d.dir.length ? buildPath(src, d.dir) : src;
		foreach (cmd; d.install)
			if (cmd.strip.length)
				steps ~= JSONValue(["cwd": JSONValue(work), "command": JSONValue(cmd)]);
		if (d.serve.length)
			steps ~= JSONValue(["cwd": JSONValue(buildPath(src, d.serve)),
					"command": JSONValue("(Library Toolbox serves this folder on 127.0.0.1:<free port>)")]);
		else if (d.run.length)
			steps ~= JSONValue(["cwd": JSONValue(work), "command": JSONValue(d.run.replace("{port}", "<free port>"))]);
	}
	j["steps"] = JSONValue(steps);
	j["note"] = "Install commands run the package's own install scripts. Everything stays inside the sandbox folder on this machine and starts only after you confirm.";
	return j;
}

/// One demo's live state.
final class DemoState
{
	string id;
	string status = "idle"; /// idle, fetching, installing, starting, running, failed, stopped
	string message;
	ushort port;
	string url;
	Pid pid;
	bool staticServer;
	bool stopStatic;
	bool cancel;
	string[] log;
	string startedAt;

	JSONValue toJson()
	{
		JSONValue j = JSONValue.emptyObject;
		j["id"] = id;
		j["status"] = status;
		j["message"] = message;
		j["port"] = port;
		j["url"] = url;
		j["sandbox"] = sandboxDir(id);
		j["fetched"] = exists(sandboxDir(id));
		j["startedAt"] = startedAt;
		JSONValue[] l;
		foreach (line; log.length > 80 ? log[$ - 80 .. $] : log)
			l ~= JSONValue(line);
		j["log"] = JSONValue(l);
		return j;
	}

	bool busy()
	{
		return status == "fetching" || status == "installing" || status == "starting" || status == "running";
	}
}

/// All demos this engine knows about.
final class DemoManager
{
	private Mutex m_;
	private DemoState[string] states_;

	this()
	{
		m_ = new Mutex();
	}

	private DemoState stateOf(string id)
	{
		if (auto s = id in states_)
			return *s;
		auto s = new DemoState();
		s.id = id;
		states_[id] = s;
		return s;
	}

	private void refreshLocked(DemoState s)
	{
		if (s.status == "running" && !s.staticServer && s.pid !is null)
		{
			auto t = s.pid.tryWaitPid();
			if (t.terminated)
			{
				s.status = "stopped";
				s.message = "The demo process ended (exit " ~ t.status.to!string ~ ").";
				s.url = "";
			}
		}
	}

	JSONValue status(string id)
	{
		synchronized (m_)
		{
			auto s = stateOf(id);
			refreshLocked(s);
			return s.toJson();
		}
	}

	JSONValue list()
	{
		JSONValue[] a;
		string[] seen;
		synchronized (m_)
			foreach (id, s; states_)
			{
				refreshLocked(s);
				a ~= s.toJson();
				seen ~= id;
			}
		if (exists(demosDir()))
			foreach (e; dirEntries(demosDir(), SpanMode.shallow))
				if (e.isDir && !seen.canFind(baseName(e.name)))
				{
					JSONValue j = JSONValue.emptyObject;
					j["id"] = baseName(e.name);
					j["status"] = "stopped";
					j["message"] = "Left from an earlier run.";
					j["sandbox"] = e.name;
					j["fetched"] = true;
					j["url"] = "";
					a ~= j;
				}
		return JSONValue(["demos": JSONValue(a)]);
	}

	/// Start in the background. The caller has already checked confirmation and validation.
	string start(string id, const DemoRun d)
	{
		synchronized (m_)
		{
			auto s = stateOf(id);
			refreshLocked(s);
			if (s.busy())
				return "the demo is already " ~ s.status;
			s.status = "fetching";
			s.message = "";
			s.log = [];
			s.url = "";
			s.cancel = false;
			s.startedAt = Clock.currTime.toISOExtString();
		}
		auto t = new Thread({ runDemo(id, d); });
		t.isDaemon = true;
		t.start();
		return "";
	}

	private void setStatus(string id, string status, string message = "")
	{
		synchronized (m_)
		{
			auto s = stateOf(id);
			if (s.cancel && status != "stopped")
				return;
			s.status = status;
			if (message.length)
				s.message = message;
		}
	}

	private bool cancelled(string id)
	{
		synchronized (m_)
			return stateOf(id).cancel;
	}

	private void addLog(string id, string line)
	{
		synchronized (m_)
		{
			auto s = stateOf(id);
			s.log ~= line;
			if (s.log.length > 400)
				s.log = s.log[$ - 400 .. $];
		}
	}

	private static string[] platformCmd(string[] argv)
	{
		version (Windows)
		{
			// npm, pnpm, yarn, bun and friends are .cmd shims on Windows.
			if (!(argv[0] == "git" || argv[0] == "node" || argv[0] == "cargo" || argv[0] == "dub"))
				return ["cmd.exe", "/d", "/c"] ~ argv;
		}
		return argv;
	}

	/// Run a command in cwd, log its output, and fail on a non-zero exit.
	private bool step(string id, string[] argv, string cwd)
	{
		addLog(id, "$ " ~ argv.join(" ") ~ "    (in " ~ cwd ~ ")");
		auto logPath = buildPath(sandboxDir(id), "step.log");
		try
		{
			auto f = File(logPath, "w");
			auto pid = spawnProcess(platformCmd(argv), devNull(), f, f, null, Config.suppressConsole, cwd);
			synchronized (m_)
				stateOf(id).pid = pid;
			auto t = wait(pid);
			f.close();
			if (exists(logPath))
			{
				auto lines = readText(logPath).splitLines();
				foreach (l; lines.length > 15 ? lines[$ - 15 .. $] : lines)
					addLog(id, "  " ~ l);
			}
			if (cancelled(id))
				return false;
			if (t != 0)
			{
				setStatus(id, "failed", argv[0] ~ " exited with " ~ t.to!string);
				return false;
			}
			return true;
		}
		catch (Exception e)
		{
			setStatus(id, "failed", "could not run " ~ argv[0] ~ ": " ~ e.msg);
			return false;
		}
	}

	private void runDemo(string id, const DemoRun d0)
	{
		alias d = d0;
		try
		{
			auto box = sandboxDir(id);
			auto src = srcDir(id);
			mkdirRecurse(box);
			if (!exists(src))
			{
				if (d.fetch == "git")
				{
					mkdirRecurse(src);
					if (!step(id, ["git", "init", "-q"], src))
						return;
					if (!step(id, ["git", "remote", "add", "origin", d.repo], src))
						return;
					if (!step(id, ["git", "fetch", "-q", "--depth", "1", "origin", d.ref_], src))
						return;
					if (!step(id, ["git", "checkout", "-q", "--detach", "FETCH_HEAD"], src))
						return;
				}
				else
				{
					if (!step(id, words(d.create), box))
						return;
					if (!exists(src))
					{
						string found;
						size_t n;
						foreach (e; dirEntries(box, SpanMode.shallow))
							if (e.isDir)
							{
								found = e.name;
								n++;
							}
						if (n == 1)
							rename(found, src);
						else
						{
							setStatus(id, "failed", "the create command did not produce one folder");
							return;
						}
					}
				}
			}
			else
				addLog(id, "Using the copy already in the sandbox.");
			if (cancelled(id))
				return;
			auto work = d.dir.length ? buildPath(src, d.dir) : src;
			setStatus(id, "installing");
			auto marker = buildPath(box, ".installed");
			if (!exists(marker))
			{
				foreach (cmd; d.install)
					if (cmd.strip.length && !step(id, words(cmd), work))
						return;
				write(marker, "ok\n");
			}
			if (cancelled(id))
				return;
			setStatus(id, "starting");
			auto port = freePort();
			synchronized (m_)
				stateOf(id).port = port;
			if (d.serve.length)
			{
				auto root = buildPath(src, d.serve);
				DemoState s;
				synchronized (m_)
				{
					s = stateOf(id);
					s.stopStatic = false;
					s.staticServer = true;
				}
				auto th = new Thread({ serveStatic(root, port, s, m_); });
				th.isDaemon = true;
				th.start();
			}
			else
			{
				auto argv = words(d.run.replace("{port}", port.to!string));
				string[string] env;
				foreach (k, v; environment.toAA())
					env[k] = v;
				env["PORT"] = port.to!string;
				env["HOST"] = "127.0.0.1";
				env["BROWSER"] = "none";
				addLog(id, "$ " ~ argv.join(" ") ~ "    (in " ~ work ~ ")");
				auto f = File(buildPath(box, "run.log"), "w");
				auto pid = spawnProcess(platformCmd(argv), devNull(), f, f, env, Config.suppressConsole, work);
				synchronized (m_)
				{
					auto s = stateOf(id);
					s.pid = pid;
					s.staticServer = false;
				}
			}
			auto deadline = MonoTime.currTime + dur!"seconds"(90);
			while (MonoTime.currTime < deadline)
			{
				Thread.sleep(dur!"msecs"(400));
				if (cancelled(id))
					return;
				if (portOpen(port))
				{
					synchronized (m_)
					{
						auto s = stateOf(id);
						s.status = "running";
						s.url = "http://127.0.0.1:" ~ port.to!string ~ (d.openPath.length ? d.openPath : "/");
						s.message = "";
					}
					return;
				}
				synchronized (m_)
				{
					auto s = stateOf(id);
					if (!s.staticServer && s.pid !is null && s.pid.tryWaitPid().terminated)
					{
						s.status = "failed";
						s.message = "The demo exited before it opened port " ~ port.to!string ~ ".";
						if (exists(buildPath(box, "run.log")))
						{
							auto lines = readText(buildPath(box, "run.log")).splitLines();
							foreach (l; lines.length > 15 ? lines[$ - 15 .. $] : lines)
								s.log ~= "  " ~ l;
						}
						return;
					}
				}
			}
			stop(id);
			setStatus(id, "failed", "The demo did not open port " ~ port.to!string ~ " within 90 seconds.");
		}
		catch (Exception e)
			setStatus(id, "failed", e.msg);
	}

	/// Stop a running or starting demo and its child processes.
	JSONValue stop(string id)
	{
		Pid p;
		bool isStatic;
		synchronized (m_)
		{
			auto s = stateOf(id);
			p = s.pid;
			isStatic = s.staticServer;
			s.stopStatic = true;
			s.cancel = true;
			if (s.status != "idle")
			{
				s.status = "stopped";
				s.message = "Stopped.";
				s.url = "";
			}
		}
		if (!isStatic && p !is null)
			killTree(p);
		synchronized (m_)
			stateOf(id).pid = null;
		return status(id);
	}

	/// Stop, then delete the sandbox folder.
	JSONValue cleanup(string id)
	{
		stop(id);
		Thread.sleep(dur!"msecs"(700));
		auto box = sandboxDir(id);
		string problem;
		if (exists(box))
		{
			try
			{
				version (Windows)
				{
					// Git marks object files read-only, and npm nests node_modules deeper than the 260-character
					// Windows path limit. Walk with the extended-length prefix, clear read-only flags, and
					// remove links (npm links file: dependencies) without following them into their targets.
					import core.sys.windows.windows;
					import std.utf : toUTF16z;
					import std.path : absolutePath;

					removeTreeWindows("\\\\?\\" ~ absolutePath(box).replace("/", "\\"));
				}
				else
					rmdirRecurse(box);
			}
			catch (Throwable e)
				problem = "could not remove " ~ box ~ ": " ~ e.msg ~ " (a program may still hold a file; try again)";
		}
		synchronized (m_)
		{
			auto s = stateOf(id);
			s.status = "idle";
			s.message = problem.length ? problem : "Removed " ~ box ~ ".";
			s.pid = null;
			s.log = [];
		}
		return status(id);
	}

	/// Stop every demo (engine shutdown).
	void stopAll()
	{
		string[] ids;
		synchronized (m_)
			foreach (id, s; states_)
				ids ~= id;
		foreach (id; ids)
			stop(id);
	}
}

private void killTree(Pid p)
{
	try
	{
		version (Windows)
		{
			auto nul = File("NUL", "w");
			auto k = spawnProcess(["taskkill.exe", "/PID", p.processID.to!string, "/T", "/F"], nul, nul);
			wait(k);
		}
		else
		{
			import core.sys.posix.signal : SIGTERM;
			import std.process : kill;

			kill(p, SIGTERM);
			wait(p);
		}
	}
	catch (Exception)
	{
	}
}

/// Minimal static file server bound to 127.0.0.1, for demos that are plain files.
private void serveStatic(string root, ushort port, DemoState s, Mutex m)
{
	import std.file : isFile;
	import std.path : extension;

	TcpSocket listener;
	try
	{
		listener = new TcpSocket();
		listener.setOption(SocketOptionLevel.SOCKET, SocketOption.REUSEADDR, true);
		listener.bind(new InternetAddress("127.0.0.1", port));
		listener.listen(16);
	}
	catch (Exception)
		return;
	scope (exit)
		listener.close();
	auto set = new SocketSet();
	while (true)
	{
		synchronized (m)
			if (s.stopStatic)
				break;
		set.reset();
		set.add(listener);
		if (Socket.select(set, null, null, dur!"msecs"(300)) <= 0)
			continue;
		Socket c;
		try
			c = listener.accept();
		catch (Exception)
			continue;
		scope (exit)
			c.close();
		try
		{
			char[8192] buf;
			auto n = c.receive(buf[]);
			if (n <= 0)
				continue;
			auto req = (cast(char[]) buf[0 .. n].dup).idup;
			string path = "/";
			auto lines = req.splitLines();
			if (lines.length)
			{
				auto w = words(lines[0]);
				if (w.length >= 2)
					path = w[1];
			}
			auto qi = path.indexOf('?');
			if (qi >= 0)
				path = path[0 .. qi];
			import std.uri : decodeComponent;

			try
				path = decodeComponent(path);
			catch (Exception)
			{
			}
			if (path.length == 0 || path.canFind("..") || path.canFind('\\') || path.canFind(':'))
			{
				sendHttp(c, 403, "text/plain", cast(ubyte[]) "forbidden".dup);
				continue;
			}
			auto rel = path[1 .. $].replace("/", dirSeparator);
			auto file = rel.length ? buildPath(root, rel) : root;
			if (exists(file) && isDir(file))
				file = buildPath(file, "index.html");
			if (!exists(file) || !isFile(file))
			{
				sendHttp(c, 404, "text/plain", cast(ubyte[]) "not found".dup);
				continue;
			}
			sendHttp(c, 200, mime(extension(file).toLower), cast(ubyte[]) read(file));
		}
		catch (Exception)
		{
		}
	}
}

private string mime(string ext)
{
	switch (ext)
	{
	case ".html":
	case ".htm":
		return "text/html; charset=utf-8";
	case ".js":
	case ".mjs":
		return "text/javascript; charset=utf-8";
	case ".css":
		return "text/css; charset=utf-8";
	case ".json":
		return "application/json";
	case ".svg":
		return "image/svg+xml";
	case ".png":
		return "image/png";
	case ".jpg":
	case ".jpeg":
		return "image/jpeg";
	case ".gif":
		return "image/gif";
	case ".webp":
		return "image/webp";
	case ".wasm":
		return "application/wasm";
	default:
		return "application/octet-stream";
	}
}

private void sendHttp(Socket c, int code, string type, ubyte[] body_)
{
	auto head = "HTTP/1.1 " ~ code.to!string ~ (code == 200 ? " OK" : " Error") ~ "\r\nContent-Type: " ~ type
		~ "\r\nContent-Length: " ~ body_.length.to!string
		~ "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
	c.send(head);
	size_t off;
	while (off < body_.length)
	{
		auto n = c.send(body_[off .. $]);
		if (n <= 0)
			break;
		off += n;
	}
}

unittest
{
	DemoRun d;
	assert(validateDemo(d).length > 0);
	d.present = true;
	d.kind = "component";
	d.fetch = "git";
	d.repo = "https://github.com/example/lib.git";
	d.ref_ = "411254839b85cf72c084677c331831e231960d1c";
	d.install = ["npm install"];
	d.run = "npm start";
	assert(validateDemo(d) == "", validateDemo(d));
	d.ref_ = "main";
	assert(validateDemo(d).canFind("pinned"));
	d.ref_ = "4112548";
	d.run = "npm start && calc";
	assert(validateDemo(d).canFind("shell"));
	d.run = "powershell -c x";
	assert(validateDemo(d).canFind("not allowed"));
	d.run = "npm start";
	d.kind = "app";
	assert(validateDemo(d).canFind("component"));
	d.kind = "component";
	d.dir = "../outside";
	assert(validateDemo(d).canFind("relative"));
	assert(validLibraryId("react-scrollama"));
	assert(!validLibraryId("../x"));
}

version (Windows)
private void removeTreeWindows(string dir)
{
	import core.sys.windows.windows;
	import std.utf : toUTF16z, toUTF8;
	import std.windows.syserror : WindowsException;

	auto pattern = toUTF16z(dir ~ "\\*");
	WIN32_FIND_DATAW fd;
	auto h = FindFirstFileW(pattern, &fd);
	if (h != INVALID_HANDLE_VALUE)
	{
		scope (exit)
			FindClose(h);
		do
		{
			auto name = toUTF8(fd.cFileName.ptr[0 .. wcslen(fd.cFileName.ptr)]);
			if (name == "." || name == "..")
				continue;
			auto full = dir ~ "\\" ~ name;
			auto w = toUTF16z(full);
			if (fd.dwFileAttributes & FILE_ATTRIBUTE_READONLY)
				SetFileAttributesW(w, fd.dwFileAttributes & ~FILE_ATTRIBUTE_READONLY);
			if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)
			{
				if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)
				{
					if (!RemoveDirectoryW(w))
						throw new WindowsException(GetLastError(), "could not remove link " ~ full);
				}
				else
					removeTreeWindows(full);
			}
			else if (!DeleteFileW(w))
				throw new WindowsException(GetLastError(), "could not delete " ~ full);
		}
		while (FindNextFileW(h, &fd));
	}
	if (!RemoveDirectoryW(toUTF16z(dir)))
		throw new WindowsException(GetLastError(), "could not remove folder " ~ dir);
}

version (Windows)
private size_t wcslen(const(wchar)* p)
{
	size_t n;
	while (p[n])
		n++;
	return n;
}
