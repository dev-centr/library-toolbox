/// Minimal HTTP/1.1 primitives for the loopback API server and the CLI's client.
module libtoolbox.httpd;

import std.conv : to;
import std.string : indexOf, split, strip, toLower;
import std.uri : decodeComponent;

import std.socket : Socket;

/// True when the last POSIX socket call was interrupted by a signal (e.g., GC stop-the-world).
package bool wasInterrupted() nothrow @nogc
{
	version (Posix)
	{
		import core.stdc.errno : errno, EINTR;

		return errno == EINTR;
	}
	else
		return false;
}

/// A parsed request.
struct Request
{
	string method;
	string target;
	string path;
	string query;
	string[string] headers; /// lower-case names
	string body_;

	/// Decoded query parameter or `def`.
	string param(string name, string def = "") const
	{
		import std.array : replace;

		foreach (kv; query.split("&"))
		{
			auto i = kv.indexOf('=');
			auto k = i < 0 ? kv : kv[0 .. i];
			if (k == name)
			{
				auto v = i < 0 ? "" : kv[i + 1 .. $];
				try
					return decodeComponent(v.replace("+", " "));
				catch (Exception)
					return v;
			}
		}
		return def;
	}

	/// Header value or "".
	string header(string name) const
	{
		if (auto p = name.toLower in headers)
			return *p;
		return "";
	}
}

/// A response the router returns.
struct Response
{
	int status = 200;
	string body_;
	string contentType = "application/json; charset=utf-8";
}

/// Read one request from `s`. Returns false on a closed or malformed connection.
bool readRequest(Socket s, out Request r, size_t maxBody = 1024 * 1024)
{
	ubyte[] buf;
	ubyte[4096] chunk;
	ptrdiff_t headEnd = -1;
	while (headEnd < 0)
	{
		auto n = s.receive(chunk[]);
		if (n == Socket.ERROR && wasInterrupted())
			continue;
		if (n <= 0)
			return false;
		buf ~= chunk[0 .. n];
		headEnd = (cast(string) buf).indexOf("\r\n\r\n");
		if (buf.length > 64 * 1024 && headEnd < 0)
			return false;
	}
	auto head = cast(string) buf[0 .. headEnd].idup;
	auto rest = buf[headEnd + 4 .. $];
	auto lines = head.split("\r\n");
	if (!lines.length)
		return false;
	auto parts = lines[0].split(" ");
	if (parts.length < 2)
		return false;
	r.method = parts[0];
	r.target = parts[1];
	auto q = r.target.indexOf('?');
	r.path = q < 0 ? r.target : r.target[0 .. q];
	r.query = q < 0 ? "" : r.target[q + 1 .. $];
	foreach (l; lines[1 .. $])
	{
		auto c = l.indexOf(':');
		if (c > 0)
			r.headers[l[0 .. c].strip.toLower] = l[c + 1 .. $].strip;
	}
	size_t len;
	if (auto cl = "content-length" in r.headers)
	{
		try
			len = (*cl).to!size_t;
		catch (Exception)
			return false;
	}
	if (len > maxBody)
		return false;
	auto body_ = rest.dup;
	while (body_.length < len)
	{
		auto n = s.receive(chunk[]);
		if (n == Socket.ERROR && wasInterrupted())
			continue;
		if (n <= 0)
			return false;
		body_ ~= chunk[0 .. n];
	}
	r.body_ = cast(string) body_[0 .. len].idup;
	return true;
}

/// Send everything or throw.
void sendAll(Socket s, const(void)[] data)
{
	auto b = cast(const(ubyte)[]) data;
	while (b.length)
	{
		auto n = s.send(b);
		if (n == Socket.ERROR && wasInterrupted())
			continue;
		if (n <= 0)
			throw new Exception("send failed");
		b = b[n .. $];
	}
}

private string reason(int status)
{
	switch (status)
	{
	case 200:
		return "OK";
	case 400:
		return "Bad Request";
	case 403:
		return "Forbidden";
	case 404:
		return "Not Found";
	case 415:
		return "Unsupported Media Type";
	case 421:
		return "Misdirected Request";
	default:
		return "Error";
	}
}

/// Write a complete response and close-delimit it in one buffer send.
void writeResponse(Socket s, Response r)
{
	auto payload = "HTTP/1.1 " ~ r.status.to!string ~ " " ~ reason(r.status) ~ "\r\n"
		~ "Content-Type: " ~ r.contentType ~ "\r\n"
		~ "Content-Length: " ~ r.body_.length.to!string ~ "\r\n"
		~ "Cache-Control: no-store\r\n"
		~ "Connection: close\r\n\r\n" ~ r.body_;
	sendAll(s, payload);
}

/// One blocking request to `127.0.0.1:port`. Returns the status and body.
Response call(ushort port, string method, string path, string body_ = "", string clientName = "library-cli",
		int timeoutSecs = 180)
{
	import libtoolbox.paths : clientHeader;
	import std.socket : InternetAddress, TcpSocket, SocketOption, SocketOptionLevel;
	import core.time : seconds;

	auto s = new TcpSocket();
	scope (exit)
		s.close();
	s.setOption(SocketOptionLevel.TCP, SocketOption.TCP_NODELAY, true);
	s.setOption(SocketOptionLevel.SOCKET, SocketOption.RCVTIMEO, timeoutSecs.seconds);
	s.setOption(SocketOptionLevel.SOCKET, SocketOption.SNDTIMEO, timeoutSecs.seconds);
	s.connect(new InternetAddress("127.0.0.1", port));
	auto req = method ~ " " ~ path ~ " HTTP/1.1\r\nHost: 127.0.0.1:" ~ port.to!string ~ "\r\n"
		~ clientHeader ~ ": " ~ clientName ~ "\r\n"
		~ "Connection: close\r\n";
	if (method == "POST")
		req ~= "Content-Type: application/json\r\nContent-Length: " ~ body_.length.to!string ~ "\r\n";
	req ~= "\r\n" ~ body_;
	sendAll(s, req);
	ubyte[] all;
	ubyte[4096] chunk;
	for (;;)
	{
		auto n = s.receive(chunk[]);
		if (n == Socket.ERROR && wasInterrupted())
			continue;
		if (n <= 0)
			break;
		all ~= chunk[0 .. n];
	}
	auto text = cast(string) all.idup;
	auto he = text.indexOf("\r\n\r\n");
	Response res;
	if (he < 0)
		throw new Exception("malformed response from the engine");
	res.status = text[9 .. 12].to!int;
	res.body_ = text[he + 4 .. $];
	return res;
}