/// In-app demo view: derive a component manifest from a downloaded library's source, discover its
/// themes, build a demo page (or an offscreen render) from the manifest, and serve it on loopback so
/// the desktop app can show it inside its own window. Nothing opens in a separate window.
module libtoolbox.demoview;

import core.sync.mutex : Mutex;
import core.thread : Thread;
import core.time : dur, MonoTime;
import std.algorithm : canFind, sort, startsWith, endsWith;
import std.array : join, split;
import std.base64 : Base64;
import std.conv : to;
import std.file;
import std.json;
import std.path : buildPath, dirSeparator, baseName, extension, dirName;
import std.process : Config, Pid, spawnProcess, environment, wait;
import std.socket;
import std.stdio : File;
import std.string : strip, toLower, indexOf, replace, splitLines, lastIndexOf;

import libtoolbox.demo : validLibraryId, freePort, demosDir;
import libtoolbox.model : DemoView;
import libtoolbox.paths : stateDir;

// ---------------------------------------------------------------------------------------------
// Manifest model
// ---------------------------------------------------------------------------------------------

/// One prop, parameter, or state input of a component.
struct Prop
{
	string name;
	string type;
	string default_;
	bool hasDefault;
	string role; /// content, variant, flag, number, state, event, children, icon, value, other
}

/// One component found in the source.
struct ComponentDef
{
	string name; /// exported name (StyledButton) or class name
	string tag; /// custom element tag for web components; empty otherwise
	string source; /// file relative to the source root
	string doc;
	Prop[] props;
	string[] slots;
	string[] variants; /// variant values discovered from an enum used by a variant prop
	string variantProp;
	bool renderable = true;
	string note;
}

/// A theme the demo view can apply.
struct ThemeDef
{
	string id;
	string name;
	string mode; /// light, dark, or ""
	string source; /// detected, themes-file, fallback
	string attribute; /// web: attribute set on the root element ("class" for a class)
	string value; /// web: attribute value
	string[] files; /// style files, relative to the source root (or library-toolbox/... for generated files)
}

/// Everything derived for one library.
struct Manifest
{
	string library;
	string ecosystem;
	string generator = "library-toolbox";
	ComponentDef[] components;
	ThemeDef[] themes;
	string themesFrom; /// themes-file, detected, fallback
	bool shippedLayout;
	string layoutNote;
	string[] notes;
}

// ---------------------------------------------------------------------------------------------
// Small text helpers
// ---------------------------------------------------------------------------------------------

private bool isIdent(char c)
{
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_'
		|| c == '-' || c == '$';
}

/// Remove // and /* */ comments, keeping string contents. Removed characters become spaces or
/// newlines, so every byte offset still points at the same place in the original text.
string stripComments(string s)
{
	char[] o = s.dup;
	ptrdiff_t i;
	while (i < s.length)
	{
		char c = s[i];
		if (c == '"' || c == '\'' || c == '\x60')
		{
			char q = c;
			i++;
			while (i < s.length)
			{
				if (s[i] == '\\' && q != '\x60' && i + 1 < s.length)
				{
					i += 2;
					continue;
				}
				if (s[i] == q)
				{
					i++;
					break;
				}
				if (q != '\x60' && s[i] == '\n')
					break;
				i++;
			}
			continue;
		}
		if (c == '/' && i + 1 < s.length && s[i + 1] == '/')
		{
			while (i < s.length && s[i] != '\n')
			{
				o[i] = ' ';
				i++;
			}
			continue;
		}
		if (c == '/' && i + 1 < s.length && s[i + 1] == '*')
		{
			o[i] = ' ';
			o[i + 1] = ' ';
			i += 2;
			while (i + 1 < s.length && !(s[i] == '*' && s[i + 1] == '/'))
			{
				if (s[i] != '\n')
					o[i] = ' ';
				i++;
			}
			if (i + 1 < s.length)
			{
				o[i] = ' ';
				o[i + 1] = ' ';
			}
			i += 2;
			continue;
		}
		i++;
	}
	return o.idup;
}

/// The /// or /** */ doc comment directly above byte offset `at` in the original text.
private string docAbove(string text, size_t at)
{
	if (at > text.length)
		return "";
	size_t lineStart = at;
	while (lineStart > 0 && text[lineStart - 1] != '\n')
		lineStart--;
	string[] docs;
	size_t p = lineStart;
	bool inBlock = false;
	while (p > 0)
	{
		size_t prevEnd = p - 1;
		size_t prevStart = prevEnd;
		while (prevStart > 0 && text[prevStart - 1] != '\n')
			prevStart--;
		auto line = text[prevStart .. prevEnd].strip;
		if (!inBlock && line.startsWith("///"))
			docs ~= line[3 .. $].strip;
		else if (line.endsWith("*/") || inBlock || line.startsWith("/*"))
		{
			auto l = line;
			bool top = l.startsWith("/*");
			if (l.endsWith("*/"))
				l = l[0 .. $ - 2];
			if (l.startsWith("/**") || l.startsWith("/*"))
				l = l[l.startsWith("/**") ? 3 : 2 .. $];
			else if (l.startsWith("*"))
				l = l[1 .. $];
			docs ~= l.strip;
			inBlock = !top;
			if (top)
				break;
		}
		else
			break;
		p = prevStart;
	}
	string[] fwd;
	foreach_reverse (d; docs)
		if (d.length)
			fwd ~= d;
	auto j = fwd.join(" ");
	if (j.length > 220)
		j = j[0 .. 220] ~ "...";
	return j;
}

private string kdlQuote(string s)
{
	string o = "\"";
	foreach (c; s)
	{
		if (c == '"' || c == '\\')
			o ~= '\\';
		if (c == '\n')
		{
			o ~= "\\n";
			continue;
		}
		if (c == '\r' || c == '\t')
		{
			o ~= ' ';
			continue;
		}
		o ~= c;
	}
	return o ~ "\"";
}

string htmlEscape(string s)
{
	string o;
	foreach (c; s)
	{
		switch (c)
		{
		case '&':
			o ~= "&amp;";
			break;
		case '<':
			o ~= "&lt;";
			break;
		case '>':
			o ~= "&gt;";
			break;
		case '"':
			o ~= "&quot;";
			break;
		default:
			o ~= c;
		}
	}
	return o;
}

private string unquote(string s)
{
	s = s.strip;
	if (s.length >= 2 && ((s[0] == '"' && s[$ - 1] == '"') || (s[0] == '\'' && s[$ - 1] == '\'')
			|| (s[0] == '\x60' && s[$ - 1] == '\x60')))
		return s[1 .. $ - 1];
	return s;
}

/// Split `s` on `sep` at nesting depth 0, ignoring separators inside strings.
string[] splitTop(string s, char sep)
{
	string[] o;
	int depth;
	size_t start;
	ptrdiff_t i;
	while (i < s.length)
	{
		char c = s[i];
		if (c == '"' || c == '\'' || c == '\x60')
		{
			char q = c;
			i++;
			while (i < s.length && s[i] != q)
			{
				if (s[i] == '\\')
					i++;
				i++;
			}
			i++;
			continue;
		}
		if (c == '(' || c == '[' || c == '{')
			depth++;
		else if (c == ')' || c == ']' || c == '}')
			depth--;
		else if (c == sep && depth == 0)
		{
			o ~= s[start .. i];
			start = i + 1;
		}
		i++;
	}
	o ~= s[start .. $];
	return o;
}

/// Find the matching close paren for the open paren at `open`, or s.length.
private size_t matchParen(string s, size_t open)
{
	int depth;
	size_t i = open;
	while (i < s.length)
	{
		char c = s[i];
		if (c == '"' || c == '\'' || c == '\x60')
		{
			char q = c;
			i++;
			while (i < s.length && s[i] != q)
			{
				if (s[i] == '\\')
					i++;
				i++;
			}
		}
		else if (c == '(')
			depth++;
		else if (c == ')')
		{
			depth--;
			if (depth == 0)
				return i;
		}
		i++;
	}
	return s.length;
}

private string collapseWs(string s)
{
	string o;
	bool sp;
	foreach (c; s)
	{
		if (c == ' ' || c == '\n' || c == '\r' || c == '\t')
		{
			sp = true;
			continue;
		}
		if (sp && o.length)
			o ~= ' ';
		sp = false;
		o ~= c;
	}
	return o;
}

bool safeRel(string p)
{
	if (!p.length || p[0] == '/' || p[0] == '\\' || p.canFind("..") || p.canFind(':'))
		return false;
	return true;
}

private string relTo(string root, string path)
{
	import std.path : relativePath;

	try
		return relativePath(path, root).replace("\\", "/");
	catch (Exception)
		return path;
}

/// Source files under root with one of the extensions, skipping dependencies, tests, demos, and docs.
string[] listFiles(string root, string[] exts)
{
	string[] o;
	if (!exists(root))
		return o;
	foreach (e; dirEntries(root, SpanMode.depth))
	{
		if (!e.isFile)
			continue;
		auto p = "/" ~ relTo(root, e.name);
		if (p.canFind("/node_modules/") || p.canFind("/.git/") || p.canFind("/test/") || p.canFind("/tests/")
				|| p.canFind("/dist/") || p.canFind(".test.") || p.canFind(".stories.") || p.canFind("/demo/")
				|| p.canFind("/demos/") || p.canFind("/docs/") || p.endsWith(".d.ts") || p.canFind("/library-toolbox/"))
			continue;
		if (exts.canFind(extension(p).toLower))
			o ~= e.name;
	}
	o.sort();
	return o;
}

// ---------------------------------------------------------------------------------------------
// Web component extraction
// ---------------------------------------------------------------------------------------------

/// Map class name -> tag from customElements.define('tag', Class), a local define('tag', Class)
/// helper, and the @customElement('tag') decorator.
private string[string] tagMap(string code)
{
	string[string] m;
	ptrdiff_t i;
	while ((i = code.indexOf("define(", i)) >= 0)
	{
		if (i > 0 && isIdent(code[i - 1]) && code[i - 1] != '.')
		{
			i += 7;
			continue;
		}
		size_t open = i + 6;
		size_t close = matchParen(code, open);
		if (close >= code.length)
			break;
		auto args = splitTop(code[open + 1 .. close], ',');
		if (args.length == 2)
		{
			auto tag = unquote(args[0]);
			auto cls = args[1].strip;
			if (tag.canFind("-") && cls.length && isIdent(cls[0]) && !cls.canFind(" "))
				m[cls] = tag;
		}
		i = close;
	}
	i = 0;
	while ((i = code.indexOf("@customElement(", i)) >= 0)
	{
		size_t open = i + 14;
		size_t close = matchParen(code, open);
		if (close >= code.length)
			break;
		auto tag = unquote(code[open + 1 .. close]);
		auto k = code.indexOf("class ", close);
		if (k >= 0 && k < close + 200)
		{
			size_t s = k + 6;
			size_t e = s;
			while (e < code.length && isIdent(code[e]))
				e++;
			m[code[s .. e]] = tag;
		}
		i = close;
	}
	return m;
}

private string roleForWeb(string decoType, string fieldType, string name, string def)
{
	auto t = decoType.toLower;
	auto n = name.toLower;
	if (t == "boolean" || def == "false" || def == "true" || fieldType == "boolean")
		return "flag";
	if (t == "number" || fieldType == "number")
		return "number";
	if (t == "array" || t == "object" || fieldType.endsWith("[]"))
		return "value";
	if (n == "variant" || n == "shape" || n == "status" || n == "kind" || n == "size" || n == "color"
			|| n == "align" || n == "orientation" || n == "direction" || n == "tone")
		return "variant";
	return "content";
}

/// Extract web components (custom elements, including Lit) from .ts, .js, and .mjs sources.
ComponentDef[] extractWebComponents(string root)
{
	ComponentDef[] out_;
	auto files = listFiles(root, [".ts", ".js", ".mjs"]);
	string[string] tags;
	string[] codes;
	string[] originals;
	string[] kept;
	foreach (f; files)
	{
		string text;
		try
			text = readText(f);
		catch (Exception)
			continue;
		originals ~= text;
		codes ~= stripComments(text);
		kept ~= f;
	}
	foreach (c; codes)
		foreach (k, v; tagMap(c))
			tags[k] = v;

	foreach (fi, code; codes)
	{
		ptrdiff_t i = 0;
		while ((i = code.indexOf("class ", i)) >= 0)
		{
			if (i > 0 && isIdent(code[i - 1]))
			{
				i += 6;
				continue;
			}
			size_t s = i + 6;
			while (s < code.length && code[s] == ' ')
				s++;
			size_t e = s;
			while (e < code.length && isIdent(code[e]))
				e++;
			auto cls = code[s .. e];
			auto brace = code.indexOf('{', e);
			if (brace < 0)
				break;
			auto header = code[e .. brace];
			size_t classStart = i;
			i = brace;
			if (!header.canFind("extends"))
				continue;
			auto tagp = cls in tags;
			if (tagp is null)
				continue;
			int depth = 0;
			size_t end = code.length;
			for (size_t k = brace; k < code.length; k++)
			{
				if (code[k] == '{')
					depth++;
				else if (code[k] == '}')
				{
					depth--;
					if (depth == 0)
					{
						end = k;
						break;
					}
				}
			}
			auto body = code[brace .. end];
			ComponentDef c;
			c.name = cls;
			c.tag = *tagp;
			c.source = relTo(root, kept[fi]);
			// doc: above the class keyword, or above a decorator line preceding it
			size_t docAt = classStart;
			auto orig = originals[fi];
			size_t ls = docAt;
			while (ls > 0 && orig[ls - 1] != '\n')
				ls--;
			// skip decorator lines directly above
			while (ls > 0)
			{
				size_t pe = ls - 1;
				size_t ps = pe;
				while (ps > 0 && orig[ps - 1] != '\n')
					ps--;
				if (orig[ps .. pe].strip.startsWith("@"))
					ls = ps;
				else
					break;
			}
			c.doc = docAbove(orig, ls);
			c.props = litProps(body);
			c.slots = slotsIn(body);
			out_ ~= c;
		}
	}
	out_.sort!((a, b) => a.tag < b.tag);
	return out_;
}

private Prop[] litProps(string body)
{
	Prop[] o;
	ptrdiff_t i = 0;
	while ((i = body.indexOf("@property", i)) >= 0)
	{
		// not @propertyX
		size_t after = i + 9;
		if (after < body.length && isIdent(body[after]) && body[after] != '(')
		{
			i = after;
			continue;
		}
		string opts;
		if (after < body.length && body[after] == '(')
		{
			auto close = matchParen(body, after);
			if (close >= body.length)
				break;
			opts = body[after + 1 .. close];
			after = close + 1;
		}
		size_t ls = i;
		while (ls > 0 && body[ls - 1] != '\n')
			ls--;
		auto prefix = body[ls .. i];
		while (after < body.length && (body[after] == ' ' || body[after] == '\n' || body[after] == '\t'
				|| body[after] == '\r'))
			after++;
		while (after < body.length && body[after] == '@')
		{
			while (after < body.length && body[after] != '\n')
				after++;
			while (after < body.length && (body[after] == ' ' || body[after] == '\n' || body[after] == '\t'
					|| body[after] == '\r'))
				after++;
		}
		// modifiers
		string mods = prefix;
		foreach (mod; ["override ", "declare ", "readonly ", "accessor "])
			if (body[after .. $].startsWith(mod))
			{
				mods ~= mod;
				after += mod.length;
			}
		size_t e = after;
		while (e < body.length && isIdent(body[e]))
			e++;
		auto name = body[after .. e];
		i = e > i + 9 ? e : i + 9;
		if (!name.length)
			continue;
		if (mods.canFind("private") || mods.canFind("protected") || mods.canFind("static") || name.startsWith("_"))
			continue;
		size_t stmtEnd = e;
		int depth = 0;
		while (stmtEnd < body.length)
		{
			char ch = body[stmtEnd];
			if (ch == '(' || ch == '[' || ch == '{')
				depth++;
			else if (ch == ')' || ch == ']' || ch == '}')
				depth--;
			else if ((ch == ';' || ch == '\n') && depth <= 0)
				break;
			stmtEnd++;
		}
		auto rest = body[e .. stmtEnd].strip;
		Prop p;
		p.name = name;
		if (rest.startsWith("!") || rest.startsWith("?"))
			rest = rest[1 .. $].strip;
		if (rest.startsWith(":"))
		{
			auto parts = splitTop(rest[1 .. $], '=');
			p.type = collapseWs(parts[0]);
			if (parts.length > 1)
			{
				p.default_ = collapseWs(parts[1 .. $].join("="));
				p.hasDefault = true;
			}
		}
		else if (rest.startsWith("="))
		{
			p.default_ = collapseWs(rest[1 .. $]);
			p.hasDefault = true;
		}
		if (p.default_.endsWith(";"))
			p.default_ = p.default_[0 .. $ - 1].strip;
		string decoType;
		auto tk = opts.indexOf("type:");
		if (tk >= 0)
		{
			auto t = opts[tk + 5 .. $].strip;
			size_t te = 0;
			while (te < t.length && isIdent(t[te]))
				te++;
			decoType = t[0 .. te];
			if (!p.type.length)
				p.type = decoType;
		}
		p.role = roleForWeb(decoType, p.type, name, p.default_);
		o ~= p;
	}
	return o;
}

private string[] slotsIn(string body)
{
	string[] o;
	ptrdiff_t i = 0;
	while ((i = body.indexOf("<slot", i)) >= 0)
	{
		auto end = body.indexOf('>', i);
		if (end < 0)
			break;
		auto tag = body[i .. end];
		i = end;
		if (tag.length > 5 && isIdent(tag[5]))
			continue;
		string name = "";
		auto nk = tag.indexOf("name=");
		if (nk >= 0)
		{
			auto v = tag[nk + 5 .. $];
			if (v.length > 2)
			{
				char q = v[0];
				auto qe = v.indexOf(q, 1);
				if (qe > 0)
					name = v[1 .. qe];
			}
		}
		if (!o.canFind(name))
			o ~= name;
	}
	return o;
}

// ---------------------------------------------------------------------------------------------
// D (Dew/DUI) extraction
// ---------------------------------------------------------------------------------------------

private string roleForD(string type, string name, bool isRef)
{
	auto t = collapseWs(type);
	if (t.startsWith("ref "))
	{
		isRef = true;
		t = t[4 .. $].strip;
	}
	if (t.startsWith("in "))
		t = t[3 .. $].strip;
	if (isRef && t.startsWith("State!"))
		return "state";
	if (t.canFind("Handler") || t.canFind("delegate") || t.canFind("function"))
		return "event";
	if (t.startsWith("Widget"))
		return "children";
	if (t.canFind("IconGlyph"))
		return "icon";
	if (t == "bool")
		return "flag";
	if (t == "float" || t == "double" || t == "int" || t == "size_t" || t == "uint")
		return "number";
	if (t.canFind("char)[]") || t == "string")
		return "content";
	if (t.endsWith("Variant") || t.endsWith("Style") || t.endsWith("Mode") || t.endsWith("Role"))
		return "variant";
	return "other";
}

/// Enum members declared in `code`: enum name -> members.
private string[][string] enumMembers(string code)
{
	string[][string] m;
	ptrdiff_t i = 0;
	while ((i = code.indexOf("enum ", i)) >= 0)
	{
		if (i > 0 && isIdent(code[i - 1]))
		{
			i += 5;
			continue;
		}
		size_t s = i + 5;
		while (s < code.length && code[s] == ' ')
			s++;
		size_t e = s;
		while (e < code.length && isIdent(code[e]))
			e++;
		auto name = code[s .. e];
		auto brace = code.indexOf('{', e);
		auto semi = code.indexOf(';', e);
		i = e;
		if (brace < 0 || (semi >= 0 && semi < brace))
			continue;
		auto end = code.indexOf('}', brace);
		if (end < 0)
			break;
		string[] members;
		foreach (part; splitTop(code[brace + 1 .. end], ','))
		{
			auto p = part.strip;
			auto eq = p.indexOf('=');
			if (eq >= 0)
				p = p[0 .. eq].strip;
			if (p.length)
				members ~= p;
		}
		m[name] = members;
		i = end;
	}
	return m;
}

/// Extract DUI components: public module-level functions that return Widget.
ComponentDef[] extractDuiComponents(string root)
{
	ComponentDef[] out_;
	auto files = listFiles(root, [".d"]);
	string[][string] enums;
	string[] codes;
	string[] originals;
	string[] kept;
	foreach (f; files)
	{
		string text;
		try
			text = readText(f);
		catch (Exception)
			continue;
		originals ~= text;
		codes ~= stripComments(text);
		kept ~= f;
	}
	foreach (c; codes)
		foreach (k, v; enumMembers(c))
			enums[k] = v;
	// enums in dew too? SurfaceRole etc. are fine as plain types.

	foreach (fi, code; codes)
	{
		auto lines = code.splitLines();
		auto norm = relTo(root, kept[fi]).replace("\\", "/");
		bool isLegacy = norm.endsWith("components.d");
		bool isV020 = false;
		if (norm.endsWith(".d") && !norm.endsWith("/package.d"))
		{
			foreach (pkg; [
				"source/dui/controls/", "source/dui/display/", "source/dui/layout/",
				"source/dui/navigation/", "source/dui/overlays/", "source/dui/window/"
			])
			{
				if (norm.canFind(pkg))
				{
					isV020 = true;
					break;
				}
			}
		}
		if (!isLegacy && !isV020)
			continue;
		foreach (lineIdx, line; lines)
		{
			if (!line.startsWith("Widget "))
				continue;
			size_t s = 7;
			size_t e = s;
			while (e < line.length && isIdent(line[e]))
				e++;
			auto name = line[s .. e];
			if (!name.length || line.indexOf('(', e) < 0)
				continue;
			if (!(name[0] >= 'A' && name[0] <= 'Z'))
				continue;
			string sig = lines[lineIdx .. $].join("\n");
			auto so = sig.indexOf('(');
			auto sc = matchParen(sig, so);
			if (sc >= sig.length)
				continue;
			ComponentDef c;
			c.name = name;
			c.source = relTo(root, kept[fi]);
			auto k = originals[fi].indexOf("\nWidget " ~ name ~ "(");
			c.doc = k < 0 ? "" : docAbove(originals[fi], cast(size_t) k + 1);
			foreach (pp; splitTop(sig[so + 1 .. sc], ','))
			{
				auto p = collapseWs(pp);
				if (!p.length)
					continue;
				Prop pr;
				auto eq = splitTop(p, '=');
				auto decl = eq[0].strip;
				if (eq.length > 1)
				{
					pr.default_ = eq[1 .. $].join("=").strip;
					pr.hasDefault = true;
				}
				bool isRef = false;
				if (decl.startsWith("ref "))
				{
					isRef = true;
					decl = decl[4 .. $].strip;
				}
				bool variadic = decl.endsWith("...");
				if (variadic)
					decl = decl[0 .. $ - 3].strip;
				size_t ne = decl.length;
				while (ne > 0 && isIdent(decl[ne - 1]))
					ne--;
				pr.name = decl[ne .. $];
				pr.type = decl[0 .. ne].strip ~ (variadic ? "..." : "");
				if (isRef)
					pr.type = "ref " ~ pr.type;
				if (!pr.name.length)
					continue;
				pr.role = roleForD(pr.type, pr.name, isRef);
				if (pr.role == "variant" && !c.variantProp.length)
				{
					if (auto mem = pr.type in enums)
					{
						c.variants = *mem;
						c.variantProp = pr.name;
					}
				}
				if (pr.role == "icon")
				{
					c.renderable = false;
					c.note = "needs an icon glyph; listed but not rendered in this slice";
				}
				if (pr.type.startsWith("WindowChromeMode") || pr.type.startsWith("WindowControlActions"))
				{
					c.renderable = false;
					c.note = "window chrome component; needs a window host";
				}
				c.props ~= pr;
			}
			out_ ~= c;
		}
	}
	return out_;
}

private string hex2(int v)
{
	enum digits = "0123456789abcdef";
	if (v < 0)
		v = 0;
	if (v > 255)
		v = 255;
	return [digits[v >> 4], digits[v & 15]].idup;
}

/// ColorRgba.rgb(r, g, b), ColorRgba.rgba(r, g, b, a), or ColorRgba(r, g, b, a) to #rrggbb[aa].
string rgbaExprToHex(string e)
{
	auto open = e.indexOf('(');
	auto close = e.lastIndexOf(')');
	if (open < 0 || close < open)
		return "";
	auto parts = splitTop(e[open + 1 .. close], ',');
	if (parts.length < 3)
		return "";
	int[4] v = [0, 0, 0, 255];
	foreach (i, p; parts)
	{
		if (i >= 4)
			break;
		try
			v[i] = p.strip.to!int;
		catch (Exception)
			return "";
	}
	auto hex = "#" ~ hex2(v[0]) ~ hex2(v[1]) ~ hex2(v[2]);
	if (parts.length >= 4)
		hex ~= hex2(v[3]);
	return hex;
}

/// Read DUI light and dark theme tokens from theme.d and write them as KDL style files under viewDir.
ThemeDef[] extractDuiThemes(string root, string viewDir, out string from)
{
	ThemeDef[] o;
	string themeFile;
	foreach (f; listFiles(root, [".d"]))
		if (f.replace("\\", "/").endsWith("/theme.d"))
			themeFile = f;
	if (!themeFile.length)
		return o;
	auto code = stripComments(readText(themeFile));
	mkdirRecurse(buildPath(viewDir, "themes"));
	mkdirRecurse(buildPath(viewDir, "original", "themes"));
	foreach (mode; ["light", "dark"])
	{
		auto k = code.indexOf("ThemeTokens " ~ mode ~ "Tokens()");
		if (k < 0)
			continue;
		auto end = code.indexOf("return t;", k);
		if (end < 0)
			end = code.length;
		auto body = code[k .. end];
		string kdl = "// Generated by Library Toolbox from " ~ relTo(root, themeFile) ~ " (" ~ mode ~ " tokens).\n";
		kdl ~= "theme \"" ~ mode ~ "\" mode=\"" ~ mode ~ "\" toolkit=\"dui\" {\n";
		foreach (line; body.splitLines())
		{
			auto l = line.strip;
			string kind;
			if (l.startsWith("t.colors."))
				kind = "color";
			else if (l.startsWith("t.metrics."))
				kind = "metric";
			else
				continue;
			auto eq = l.indexOf('=');
			if (eq < 0)
				continue;
			auto lhs = l[0 .. eq].strip;
			auto dot = lhs.lastIndexOf('.');
			auto field = lhs[dot + 1 .. $];
			auto rhs = l[eq + 1 .. $].strip;
			if (rhs.endsWith(";"))
				rhs = rhs[0 .. $ - 1].strip;
			if (kind == "color")
			{
				auto hex = rgbaExprToHex(rhs);
				if (hex.length)
					kdl ~= "    color \"" ~ field ~ "\" \"" ~ hex ~ "\"\n";
			}
			else
			{
				auto num = rhs.endsWith("f") ? rhs[0 .. $ - 1] : rhs;
				kdl ~= "    metric \"" ~ field ~ "\" " ~ num ~ "\n";
			}
		}
		kdl ~= "}\n";
		write(buildPath(viewDir, "themes", mode ~ ".kdl"), kdl);
		write(buildPath(viewDir, "original", "themes", mode ~ ".kdl"), kdl);
		ThemeDef t;
		t.id = mode;
		t.name = mode == "light" ? "Light (DUI)" : "Dark (DUI)";
		t.mode = mode;
		t.source = "detected";
		t.files = ["library-toolbox/themes/" ~ mode ~ ".kdl"];
		o ~= t;
	}
	from = o.length ? "detected" : "";
	return o;
}

// ---------------------------------------------------------------------------------------------
// Theme discovery (web) and the themes file convention
// ---------------------------------------------------------------------------------------------

/// Names of the optional themes file an author can ship, checked in this order.
immutable string[] themesFileNames = [
	"library-toolbox.themes.kdl", ".library-toolbox/themes.kdl", "library-toolbox.themes.kdl"
];

struct ThemesFile
{
	bool found;
	string path;
	ThemeDef[] themes;
	string layout; /// optional shipped demo page layout
	string[] errors;
}

/// Split a KDL line into tokens; quoted strings lose their quotes; key="v" stays one token.
private string[] kdlTokens(string l)
{
	string[] o;
	ptrdiff_t i;
	while (i < l.length)
	{
		while (i < l.length && (l[i] == ' ' || l[i] == '\t'))
			i++;
		if (i >= l.length || l[i] == '{')
			break;
		string tok;
		while (i < l.length && l[i] != ' ' && l[i] != '\t' && l[i] != '{')
		{
			if (l[i] == '"')
			{
				i++;
				while (i < l.length && l[i] != '"')
				{
					if (l[i] == '\\' && i + 1 < l.length)
						i++;
					tok ~= l[i];
					i++;
				}
				i++;
				continue;
			}
			tok ~= l[i];
			i++;
		}
		o ~= tok;
	}
	return o;
}

/// Read the optional themes file: `theme "id" name="..." mode="dark" attribute="data-theme" value="x" { file "path" }`
/// and an optional `layout "path"` for a shipped demo page.
ThemesFile readThemesFile(string root)
{
	ThemesFile tf;
	foreach (n; ["library-toolbox.themes.kdl", ".library-toolbox/themes.kdl"])
	{
		auto p = buildPath(root, n.replace("/", dirSeparator));
		if (exists(p))
		{
			tf.found = true;
			tf.path = n;
			break;
		}
	}
	if (!tf.found)
		return tf;
	auto text = readText(buildPath(root, tf.path.replace("/", dirSeparator)));
	foreach (raw; stripComments(text).splitLines())
	{
		auto l = raw.strip;
		if (!l.length || l == "}")
			continue;
		auto toks = kdlTokens(l);
		if (!toks.length)
			continue;
		if (toks[0] == "themes")
			continue;
		if (toks[0] == "theme" && toks.length >= 2)
		{
			ThemeDef t;
			t.id = toks[1];
			t.name = t.id;
			t.source = "themes-file";
			foreach (kv; toks[2 .. $])
			{
				auto eq = kv.indexOf('=');
				if (eq <= 0)
					continue;
				auto k = kv[0 .. eq];
				auto v = kv[eq + 1 .. $];
				if (k == "name")
					t.name = v;
				else if (k == "mode")
					t.mode = v;
				else if (k == "attribute")
					t.attribute = v;
				else if (k == "value")
					t.value = v;
				else if (k == "class")
				{
					t.attribute = "class";
					t.value = v;
				}
			}
			tf.themes ~= t;
			continue;
		}
		if (toks[0] == "file" && toks.length >= 2 && tf.themes.length)
		{
			auto f = toks[1].replace("\\", "/");
			if (safeRel(f))
				tf.themes[$ - 1].files ~= f;
			else
				tf.errors ~= "ignored unsafe file path " ~ f;
			continue;
		}
		if (toks[0] == "layout" && toks.length >= 2 && safeRel(toks[1]))
			tf.layout = toks[1];
	}
	foreach (ref t; tf.themes)
		if (!t.mode.length)
		{
			if (t.id.toLower.canFind("dark"))
				t.mode = "dark";
			else if (t.id.toLower.canFind("light"))
				t.mode = "light";
		}
	return tf;
}

/// Detect web themes from CSS selectors such as [data-lcars-theme="ds9"], .dark, or .theme-dark.
ThemeDef[] detectWebThemes(string root)
{
	ThemeDef[] o;
	string[] names;
	string[string] attrOf;
	string[][string] filesOf;
	foreach (f; listFiles(root, [".css", ".scss"]))
	{
		string css;
		try
			css = stripComments(readText(f));
		catch (Exception)
			continue;
		auto rel = relTo(root, f);
		ptrdiff_t i = 0;
		while ((i = css.indexOf("[data-", i)) >= 0)
		{
			auto end = css.indexOf(']', i);
			if (end < 0)
				break;
			auto sel = css[i + 1 .. end];
			i = end;
			auto eq = sel.indexOf('=');
			if (eq < 0)
				continue;
			auto attr = sel[0 .. eq].strip;
			if (!attr.endsWith("theme"))
				continue;
			auto val = unquote(sel[eq + 1 .. $].strip);
			if (!val.length || val.canFind(" "))
				continue;
			if (!names.canFind(val))
				names ~= val;
			attrOf[val] = attr;
			if (!filesOf.get(val, []).canFind(rel))
				filesOf[val] ~= rel;
		}
		foreach (cand; ["dark", "light"])
		{
			bool hit = css.canFind("." ~ cand ~ " ") || css.canFind("." ~ cand ~ "{") || css.canFind("." ~ cand ~ ",")
				|| css.canFind(".theme-" ~ cand);
			if (!hit)
				continue;
			if (!names.canFind(cand))
				names ~= cand;
			attrOf["class:" ~ cand] = "class";
			if (!filesOf.get(cand, []).canFind(rel))
				filesOf[cand] ~= rel;
		}
	}
	// Aliases: a theme listed only as an alias in [data-x-theme="a"], [data-x-theme="b"] blocks is kept;
	// the dropdown shows every selector value, which is honest about what the CSS defines.
	foreach (n; names)
	{
		ThemeDef t;
		t.id = n;
		t.name = n;
		t.source = "detected";
		if (auto a = n in attrOf)
		{
			t.attribute = *a;
			t.value = n;
		}
		else if (("class:" ~ n) in attrOf)
		{
			t.attribute = "class";
			t.value = n;
		}
		auto ln = n.toLower;
		if (ln.canFind("dark"))
			t.mode = "dark";
		else if (ln.canFind("light"))
			t.mode = "light";
		t.files = filesOf.get(n, []);
		o ~= t;
	}
	return o;
}

ThemeDef[] fallbackThemes()
{
	ThemeDef[] o;
	foreach (m; ["light", "dark"])
	{
		ThemeDef t;
		t.id = "lt-" ~ m;
		t.name = m == "light" ? "Light (Library Toolbox)" : "Dark (Library Toolbox)";
		t.mode = m;
		t.source = "fallback";
		t.files = ["library-toolbox/themes/" ~ m ~ ".css"];
		o ~= t;
	}
	return o;
}

immutable string fallbackLightCss = "/* Library Toolbox fallback light theme: context for components when a library ships no theme. */\n"
	~ ":root {\n  --lt-bg: #fafafa;\n  --lt-surface: #ffffff;\n  --lt-text: #18181b;\n  --lt-muted: #71717a;\n"
	~ "  --lt-border: #d4d4d8;\n  --lt-accent: #2563eb;\n  color-scheme: light;\n}\n";

immutable string fallbackDarkCss = "/* Library Toolbox fallback dark theme: context for components when a library ships no theme. */\n"
	~ ":root {\n  --lt-bg: #09090b;\n  --lt-surface: #18181b;\n  --lt-text: #fafafa;\n  --lt-muted: #a1a1aa;\n"
	~ "  --lt-border: #3f3f46;\n  --lt-accent: #60a5fa;\n  color-scheme: dark;\n}\n";

/// Look for a shipped demo page layout: a demo, example, or docs folder with HTML, or a root index.html.
bool detectShippedLayout(string root, out string note)
{
	string[] hits;
	foreach (d; ["demo", "demos", "example", "examples", "docs", "storybook", ".storybook"])
		if (exists(buildPath(root, d)) && isDir(buildPath(root, d)))
			hits ~= d ~ "/";
	if (exists(buildPath(root, "index.html")))
		hits ~= "index.html";
	if (!hits.length)
	{
		note = "no demo page layout found in the source";
		return false;
	}
	note = "the source ships " ~ hits.join(", ") ~ "; this view still uses the generated sectioned layout";
	return true;
}

// ---------------------------------------------------------------------------------------------
// KDL output
// ---------------------------------------------------------------------------------------------

string manifestKdl(const Manifest m)
{
	string o = "// Component manifest generated by Library Toolbox from the library source. Do not edit;\n";
	o ~= "// it is rebuilt whenever the demo view is prepared.\n";
	o ~= "manifest version=1 library=" ~ kdlQuote(m.library) ~ " ecosystem=" ~ kdlQuote(m.ecosystem)
		~ " generator=" ~ kdlQuote(m.generator) ~ " {\n";
	o ~= "    layout shipped=" ~ (m.shippedLayout ? "#true" : "#false");
	if (m.layoutNote.length)
		o ~= " note=" ~ kdlQuote(m.layoutNote);
	o ~= "\n";
	o ~= "    themes from=" ~ kdlQuote(m.themesFrom) ~ " {\n";
	foreach (t; m.themes)
	{
		o ~= "        theme " ~ kdlQuote(t.id) ~ " name=" ~ kdlQuote(t.name) ~ " source=" ~ kdlQuote(t.source);
		if (t.mode.length)
			o ~= " mode=" ~ kdlQuote(t.mode);
		if (t.attribute.length)
			o ~= " attribute=" ~ kdlQuote(t.attribute) ~ " value=" ~ kdlQuote(t.value);
		if (t.files.length)
		{
			o ~= " {\n";
			foreach (f; t.files)
				o ~= "            file " ~ kdlQuote(f) ~ "\n";
			o ~= "        }\n";
		}
		else
			o ~= "\n";
	}
	o ~= "    }\n";
	foreach (c; m.components)
	{
		o ~= "    component " ~ kdlQuote(c.name);
		if (c.tag.length)
			o ~= " tag=" ~ kdlQuote(c.tag);
		o ~= " source=" ~ kdlQuote(c.source);
		if (!c.renderable)
			o ~= " renderable=#false";
		o ~= " {\n";
		if (c.doc.length)
			o ~= "        doc " ~ kdlQuote(c.doc) ~ "\n";
		if (c.note.length)
			o ~= "        note " ~ kdlQuote(c.note) ~ "\n";
		foreach (p; c.props)
		{
			o ~= "        prop " ~ kdlQuote(p.name) ~ " type=" ~ kdlQuote(p.type) ~ " role=" ~ kdlQuote(p.role);
			if (p.hasDefault)
				o ~= " default=" ~ kdlQuote(p.default_);
			o ~= "\n";
		}
		foreach (s; c.slots)
			o ~= "        slot " ~ kdlQuote(s) ~ "\n";
		if (c.variants.length)
		{
			o ~= "        variants prop=" ~ kdlQuote(c.variantProp);
			foreach (v; c.variants)
				o ~= " " ~ kdlQuote(v);
			o ~= "\n";
		}
		o ~= "    }\n";
	}
	foreach (n; m.notes)
		o ~= "    note " ~ kdlQuote(n) ~ "\n";
	o ~= "}\n";
	return o;
}

// ---------------------------------------------------------------------------------------------
// Demo page generation (web)
// ---------------------------------------------------------------------------------------------

private string sampleLabel(string tag)
{
	auto i = tag.indexOf('-');
	auto n = i >= 0 ? tag[i + 1 .. $] : tag;
	return n.replace("-", " ");
}

/// Markup for one instance of a web component, with sample content.
private string webInstance(const ComponentDef c)
{
	string attrs;
	foreach (p; c.props)
	{
		if (p.role != "content")
			continue;
		auto n = p.name.toLower;
		if ((n == "label" || n == "title" || n == "text") && !p.default_.length)
			attrs ~= " " ~ p.name ~ "=\"" ~ htmlEscape(sampleLabel(c.tag)) ~ "\"";
	}
	string content;
	if (c.slots.canFind(""))
		content = htmlEscape(sampleLabel(c.tag));
	return "<" ~ c.tag ~ attrs ~ ">" ~ content ~ "</" ~ c.tag ~ ">";
}

private string jsonStr(string s)
{
	return JSONValue(s).toString();
}

/// The generated demo page: sections per component, theme support, and a live style channel.
string webDemoHtml(const Manifest m, const DemoView d, string libraryLabel)
{
	string scripts;
	foreach (s; d.scripts)
		scripts ~= "<script src=\"../src/" ~ htmlEscape(s) ~ "\"></script>\n";
	foreach (s; d.modules)
		scripts ~= "<script type=\"module\" src=\"../src/" ~ htmlEscape(s) ~ "\"></script>\n";
	string links;
	foreach (s; d.styles)
		links ~= "<link rel=\"stylesheet\" href=\"../src/" ~ htmlEscape(s) ~ "\">\n";

	string sections;
	foreach (c; m.components)
	{
		sections ~= "<section class=\"lt-section\" data-component=\"" ~ htmlEscape(c.tag) ~ "\">\n";
		sections ~= "  <h2 class=\"lt-name\">" ~ htmlEscape(c.tag) ~ " <span class=\"lt-class\">" ~ htmlEscape(c.name)
			~ "</span></h2>\n";
		if (c.doc.length)
			sections ~= "  <p class=\"lt-doc\">" ~ htmlEscape(c.doc.replace("`", "")) ~ "</p>\n";
		sections ~= "  <div class=\"lt-box\">\n    " ~ webInstance(c) ~ "\n  </div>\n";
		if (c.props.length)
		{
			sections ~= "  <table class=\"lt-props\"><thead><tr><th>Prop</th><th>Type</th><th>Default</th>"
				~ "<th>Role</th></tr></thead><tbody>\n";
			foreach (p; c.props)
				sections ~= "    <tr><td>" ~ htmlEscape(p.name) ~ "</td><td>" ~ htmlEscape(p.type) ~ "</td><td>"
					~ (p.hasDefault ? htmlEscape(p.default_) : "") ~ "</td><td>" ~ htmlEscape(p.role) ~ "</td></tr>\n";
			sections ~= "  </tbody></table>\n";
		}
		sections ~= "</section>\n";
	}

	string themeJson = "[";
	foreach (i, t; m.themes)
	{
		if (i)
			themeJson ~= ",";
		themeJson ~= "{\"id\":" ~ jsonStr(t.id) ~ ",\"attribute\":" ~ jsonStr(t.attribute) ~ ",\"value\":"
			~ jsonStr(t.value) ~ ",\"mode\":" ~ jsonStr(t.mode) ~ "}";
	}
	themeJson ~= "]";

	return "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n"
		~ "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'; frame-src 'none'; object-src 'none'\">\n"
		~ "<title>" ~ htmlEscape(libraryLabel) ~ " demo</title>\n" ~ links
		~ "<link rel=\"stylesheet\" id=\"lt-theme-css\" href=\"themes/current.css\">\n<style>\n"
		~ "  body { margin: 0; padding: 16px; background: var(--lt-bg, var(--lib-bg, Canvas)); color: var(--lt-text, inherit); font: 14px system-ui, sans-serif; }\n"
		~ "  html[data-lt-fallback] body { background: var(--lt-bg); color: var(--lt-text); }\n"
		~ "  .lt-head { margin: 0 0 12px; font-size: 13px; opacity: .75; }\n"
		~ "  .lt-section { margin: 0 0 20px; }\n"
		~ "  .lt-name { margin: 0 0 6px; font-size: 14px; font-weight: 600; font-family: ui-monospace, monospace; }\n"
		~ "  .lt-class { font-weight: 400; opacity: .7; margin-left: 6px; }\n"
		~ "  .lt-doc { margin: 0 0 6px; font-size: 12px; opacity: .75; }\n"
		~ "  .lt-box { padding: 20px; border: 1px solid var(--lt-border, currentColor); border-radius: 8px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }\n"
		~ "  .lt-props { margin-top: 6px; border-collapse: collapse; font-size: 12px; }\n"
		~ "  .lt-props th, .lt-props td { border-bottom: 1px solid var(--lt-border, currentColor); padding: 2px 10px 2px 0; text-align: left; font-family: ui-monospace, monospace; }\n"
		~ "</style>\n" ~ scripts ~ "</head>\n<body>\n<p class=\"lt-head\">" ~ htmlEscape(libraryLabel) ~ ": "
		~ m.components.length.to!string
		~ " components derived from the source by Library Toolbox. Each component is shown in its own section.</p>\n"
		~ sections ~ "<style id=\"lt-live\"></style>\n<script>\n(function () {\n  var themes = " ~ themeJson ~ ";\n"
		~ "  function apply(id) {\n    var t = themes.filter(function (x) { return x.id === id; })[0];\n    if (!t) return;\n"
		~ "    var root = document.documentElement;\n"
		~ "    themes.forEach(function (x) {\n      if (x.attribute === 'class') root.classList.remove(x.value);\n"
		~ "      else if (x.attribute && root.getAttribute(x.attribute) === x.value) root.removeAttribute(x.attribute);\n    });\n"
		~ "    if (t.attribute === 'class') root.classList.add(t.value);\n    else if (t.attribute) root.setAttribute(t.attribute, t.value);\n"
		~ "    if (t.id.indexOf('lt-') === 0) root.setAttribute('data-lt-fallback', t.id); else root.removeAttribute('data-lt-fallback');\n"
		~ "    document.getElementById('lt-theme-css').href = 'theme-' + encodeURIComponent(t.id) + '.css?v=' + Date.now();\n  }\n"
		~ "  window.addEventListener('message', function (e) {\n    var d = e.data || {};\n    if (d.type === 'lt-theme') apply(d.theme);\n"
		~ "    if (d.type === 'lt-style') document.getElementById('lt-live').textContent = String(d.css || '');\n"
		~ "    if (d.type === 'lt-reload') location.reload();\n  });\n"
		~ "  var q = new URLSearchParams(location.search);\n  apply(q.get('theme') || (themes[0] && themes[0].id));\n"
		~ "  if (window.parent !== window) window.parent.postMessage({ type: 'lt-ready' }, '*');\n})();\n</script>\n</body>\n</html>\n";
}

// ---------------------------------------------------------------------------------------------
// DUI render host generation
// ---------------------------------------------------------------------------------------------

private string dStr(string s)
{
	string o = "\"";
	foreach (c; s)
	{
		if (c == '"' || c == '\\')
			o ~= '\\';
		if (c == '\n' || c == '\r')
			continue;
		o ~= c;
	}
	return o ~ "\"";
}

/// A D expression for a sample value of one parameter, or "" when the default can be used.
private string duiArg(const ComponentDef c, const Prop p, ref string[] decls, ref int stateCount)
{
	auto t = p.type;
	auto bare = t.startsWith("ref ") ? t[4 .. $].strip : t;
	if (p.role == "state")
	{
		auto inner = bare[6 .. $];
		string init = "0";
		if (inner == "bool")
			init = (c.name == "SwitchControl" || c.name == "Dialog" || c.name == "PopupMenu") ? "true" : "false";
		else if (inner == "float" || inner == "double")
			init = "40";
		else if (inner == "string")
			init = dStr("Sample text");
		auto v = "st" ~ (stateCount++).to!string;
		decls ~= "State!" ~ inner ~ " " ~ v ~ " = State!" ~ inner ~ "(" ~ init ~ ");";
		return v;
	}
	if (p.role == "event")
		return p.hasDefault ? "" : "null";
	if (p.role == "children")
	{
		if (bare.endsWith("..."))
			return "Label(" ~ dStr("First item") ~ "), Label(" ~ dStr("Second item") ~ ")";
		if (bare.endsWith("[]"))
			return "[Label(" ~ dStr("First item") ~ "), Label(" ~ dStr("Second item") ~ ")]";
		return "Label(" ~ dStr("Content") ~ ")";
	}
	if (bare.startsWith("const(char)[][][]"))
		return "[[" ~ dStr("scrollama") ~ ", " ~ dStr("web") ~ "], [" ~ dStr("dui") ~ ", " ~ dStr("d") ~ "]]";
	if (bare.startsWith("const(char)[][]"))
	{
		if (p.name.toLower.canFind("column"))
			return "[" ~ dStr("Name") ~ ", " ~ dStr("Kind") ~ "]";
		return "[" ~ dStr("Overview") ~ ", " ~ dStr("Details") ~ ", " ~ dStr("History") ~ "]";
	}
	if (bare == "AccordionSection[]")
		return "[AccordionSection(" ~ dStr("Section one") ~ ", Label(" ~ dStr("Section content")
			~ ")), AccordionSection(" ~ dStr("Section two") ~ ", Label(" ~ dStr("More content") ~ "))]";
	if (bare == "MenuItemSpec[]")
		return "[MenuItemSpec(" ~ dStr("Rename") ~ "), MenuItemSpec(" ~ dStr("Duplicate") ~ "), MenuItemSpec("
			~ dStr("Delete") ~ ")]";
	if (p.role == "content")
	{
		auto n = p.name.toLower;
		if (n == "subtitle" || n == "message")
			return dStr("A short supporting line");
		if (n == "placeholder")
			return p.hasDefault ? "" : dStr("Placeholder");
		return dStr(c.name ~ " sample");
	}
	if (p.role == "number")
	{
		if (p.name == "value01")
			return "0.6";
		if (p.name == "viewportHeight")
			return "90";
		return p.hasDefault ? "" : "1";
	}
	if (p.role == "flag")
	{
		if (p.name == "visible" || p.name == "open")
			return "true";
		return p.hasDefault ? "" : "false";
	}
	if (p.role == "variant")
		return p.hasDefault ? "" : (bare ~ ".init");
	return p.hasDefault ? "" : (bare ~ ".init");
}

/// D source of the offscreen host that renders the manifest sections to a PNG.
string duiHostSource(const Manifest m, string libraryLabel)
{
	string tpl;
	string[] decls;
	string[] uniqDecls;
	string sections;
	int stateCount;
	foreach (c; m.components)
	{
		string[] variants = c.variants.length ? c.variants.dup : [""];
		string items;
		string note;
		if (!c.renderable)
			note = c.note;
		else
		{
			foreach (v; variants)
			{
				string[] args;
				bool skip = false;
				foreach (p; c.props)
				{
					if (v.length && p.name == c.variantProp)
					{
						args ~= p.type ~ "." ~ v;
						continue;
					}
					if (p.role == "icon")
					{
						skip = true;
						break;
					}
					auto a = duiArg(c, p, decls, stateCount);
					args ~= a; // "" means default: D has no default-argument skipping, so fill below
				}
				if (skip)
				{
					note = c.note;
					break;
				}
				// fill default-skipped args only if they are trailing; otherwise use explicit defaults
				string[] fixed;
				foreach (k, p; c.props)
				{
					if (args[k].length)
						fixed ~= args[k];
					else if (p.hasDefault)
						fixed ~= p.default_;
					else
						fixed ~= args[k];
				}
				items ~= "            HStack(\n";
				if (v.length)
					items ~= "                Label(" ~ dStr(v) ~ ", LabelStyle.caption).width(84),\n";
				items ~= "                " ~ c.name ~ "(" ~ fixed.join(", ") ~ "),\n";
				items ~= "            ).spacing(8).alignItems(AlignItems.Center),\n";
			}
		}
		sections ~= "        section(" ~ dStr(c.name) ~ ", " ~ dStr(note) ~ ", [\n" ~ items ~ "        ]),\n";
	}
	string[] seen;
	foreach (d; decls)
		if (!seen.canFind(d))
		{
			seen ~= d;
			uniqDecls ~= d;
		}

	tpl = q"{// Generated by Library Toolbox from the component manifest of }" ~ libraryLabel ~ q"{. Do not edit.
module lt_dui_host;

import std.file : read, readText, write;
import std.stdio : writeln, stderr;
import std.string : strip, splitLines, indexOf;
import dew.backend.software : SoftwareBackend;
import dui;

LT_DECLS
Widget section(string name, string note, Widget[] items)
{
    Widget[] body;
    if (note.length)
        body ~= Label(note, LabelStyle.secondary);
    foreach (it; items)
        body ~= it;
    auto box = hintSurface(
        VStack(body).spacing(10).padding(20).width(Length.percent(100)).alignItems(AlignItems.Start),
        SurfaceRole.card, true, 8);
    return VStack(Label(name, LabelStyle.headline), box)
        .spacing(6).width(Length.percent(100)).alignItems(AlignItems.Stretch);
}

int hexVal(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

bool parseHex(string s, out ColorRgba c)
{
    if (s.length != 7 && s.length != 9) return false;
    if (s[0] != '#') return false;
    int[4] v = [0, 0, 0, 255];
    foreach (i; 0 .. (s.length - 1) / 2)
    {
        int hi = hexVal(s[1 + i * 2]);
        int lo = hexVal(s[2 + i * 2]);
        if (hi < 0 || lo < 0) return false;
        v[i] = hi * 16 + lo;
    }
    c = ColorRgba(cast(ubyte) v[0], cast(ubyte) v[1], cast(ubyte) v[2], cast(ubyte) v[3]);
    return true;
}

string unq(string s)
{
    s = s.strip;
    if (s.length >= 2 && s[0] == '"' && s[$ - 1] == '"')
        return s[1 .. $ - 1];
    return s;
}

/// Apply `color "name" "#hex"` lines from a Library Toolbox theme KDL file.
void applyThemeFile(ref ThemeTokens t, string path)
{
    foreach (line; readText(path).splitLines())
    {
        auto l = line.strip;
        if (l.length < 6 || l[0 .. 6] != "color ")
            continue;
        auto rest = l[6 .. $].strip;
        if (rest.length < 2 || rest[0] != '"')
            continue;
        auto q = rest.indexOf('"', 1);
        if (q < 0)
            continue;
        auto name = rest[1 .. q];
        auto val = unq(rest[q + 1 .. $]);
        ColorRgba col;
        if (!parseHex(val, col))
            continue;
        switch (name)
        {
LT_CASES        default:
            break;
        }
    }
}

int main(string[] args)
{
    if (args.length < 5)
    {
        stderr.writeln("usage: lt-dui-host <light|dark> <theme.kdl> <out.png> <width>");
        return 2;
    }
    const dark = args[1] == "dark";
    const width = 900;
    const height = 6000;
    DuiApp app;
    Widget build(ref UiBuilder ui) @trusted {
        return VStack(
LT_SECTIONS        ).spacing(18).padding(20).width(Length.percent(100)).alignItems(AlignItems.Stretch);
    }
    app.init(&build, new SoftwareBackend(width, height));
    app.theme.reset(dark ? ThemeMode.dark : ThemeMode.light);
    applyThemeFile(app.theme.current, args[2]);
    app.dew.resize(width, height);
    app.frame();
    app.frame();
    auto sb = cast(SoftwareBackend) app.dew.backend;
    if (sb is null)
    {
        stderr.writeln("no software backend");
        return 3;
    }
    // Crop to the content: the lowest row whose pixels differ from the bottom row's background.
    uint used = height;
    auto px = sb.pixels;
    size_t last = cast(size_t) (height - 1) * width * 4;
    while (used > 1)
    {
        size_t row = cast(size_t) (used - 1) * width * 4;
        bool diff = false;
        foreach (x; 0 .. width)
        {
            size_t a = row + x * 4;
            size_t b = last + x * 4;
            if (px[a] != px[b] || px[a + 1] != px[b + 1] || px[a + 2] != px[b + 2])
            {
                diff = true;
                break;
            }
        }
        if (diff)
            break;
        used--;
    }
    used += 20;
    if (used > height)
        used = height;
    auto cropped = px[0 .. cast(size_t) used * width * 4];
    write(args[3], encodeRgbaToPng(cropped, width, used));
    writeln("rendered ", width, "x", used);
    return 0;
}
}";
	return fillHost(tpl, uniqDecls.join("\n"), duiColorCases(), sections);
}

private string duiColorCases()
{
	string[] fields = ["windowBackground", "controlBackground", "groupedBackground", "sidebarBackground",
		"toolbarBackground", "label", "secondaryLabel", "tertiaryLabel", "quaternaryLabel", "separator", "accent",
		"accentPressed", "onAccent", "controlBorder", "focusRing", "destructive", "onDestructive",
		"textFieldBackground", "searchFieldBackground", "selectedContentBackground", "selectedText",
		"checkboxStroke", "checkboxFill", "switchTrackOff", "switchTrackOn", "switchThumb", "cardBackground",
		"cardBorder", "popoverBackground", "mutedBackground", "hoverBackground", "pressedBackground",
		"disabledBackground", "disabledLabel", "success", "warning", "backdrop", "link", "highlightTint"];
	string o;
	foreach (f; fields)
		o ~= "        case \"" ~ f ~ "\": t.colors." ~ f ~ " = col; break;\n";
	return o;
}

string fillHost(string tpl, string decls, string cases, string sections)
{
	return tpl.replace("LT_DECLS", decls).replace("LT_CASES", cases).replace("LT_SECTIONS", sections);
}

string duiHostDubSdl(string duiSrcPath)
{
	return "name \"lt-dui-host\"\n" ~ "targetType \"executable\"\n" ~ "targetName \"lt-dui-host\"\n"
		~ "dependency \"dui\" path=\"" ~ duiSrcPath.replace("\\", "/") ~ "\"\n"
		~ "versions \"DewHeadless\" \"Tgc_default\"\n";
}

// ---------------------------------------------------------------------------------------------
// Validation, plan, and the view manager
// ---------------------------------------------------------------------------------------------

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

private string[] words(string cmd)
{
	string[] o;
	foreach (w; cmd.split())
		o ~= w;
	return o;
}

immutable string[] viewPrograms = ["npm", "pnpm", "yarn", "bun", "node", "dub"];

/// Why this demo view cannot be prepared, or empty when it can.
string validateView(const DemoView d)
{
	if (!d.present)
		return "this library has no demo view in the catalog";
	if (d.ecosystem != "web-components" && d.ecosystem != "dui")
		return "demo-view ecosystem must be web-components or dui";
	if (!d.repo.startsWith("https://"))
		return "the source repository must be an https:// URL";
	if (hasShellChars(d.repo))
		return "the source repository URL has characters that are not allowed";
	if (!isHex(d.ref_))
		return "the source must be pinned to a commit id (7 to 40 hex digits)";
	foreach (cmd; d.install ~ d.build)
	{
		if (!cmd.strip.length)
			continue;
		auto w = words(cmd);
		if (!viewPrograms.canFind(w[0]))
			return "program " ~ w[0] ~ " is not allowed for demo views";
		if (hasShellChars(cmd))
			return "a demo view command has shell characters that are not allowed";
	}
	foreach (p; d.scripts ~ d.modules ~ d.styles)
		if (!safeRel(p))
			return "script and style paths must be relative and inside the source";
	return "";
}

string viewSandbox(string id)
{
	return buildPath(demosDir(), id.replace(":", "_") ~ ".view");
}

private string vsrc(string id)
{
	return buildPath(viewSandbox(id), "src");
}

private string vdir(string id)
{
	return buildPath(viewSandbox(id), "view");
}

/// The commands a prepare would run, for the confirmation screen.
JSONValue viewPlanJson(string id, string label, const DemoView d)
{
	JSONValue j = JSONValue.emptyObject;
	j["id"] = id;
	auto why = validateView(d);
	j["available"] = why.length == 0;
	j["reason"] = why;
	j["ecosystem"] = d.ecosystem;
	j["sandbox"] = viewSandbox(id);
	j["fetched"] = exists(vsrc(id));
	JSONValue[] steps;
	if (why.length == 0)
	{
		auto src = vsrc(id);
		if (!exists(src))
		{
			steps ~= JSONValue(["cwd": JSONValue(src), "command": JSONValue("git init -q")]);
			steps ~= JSONValue(["cwd": JSONValue(src), "command": JSONValue("git remote add origin " ~ d.repo)]);
			steps ~= JSONValue(["cwd": JSONValue(src), "command": JSONValue("git fetch -q --depth 1 origin " ~ d.ref_)]);
			steps ~= JSONValue(["cwd": JSONValue(src), "command": JSONValue("git checkout -q --detach FETCH_HEAD")]);
		}
		foreach (cmd; d.install ~ d.build)
			if (cmd.strip.length)
				steps ~= JSONValue(["cwd": JSONValue(src), "command": JSONValue(cmd)]);
		if (d.ecosystem == "dui")
			steps ~= JSONValue(["cwd": JSONValue(buildPath(vdir(id), "host")),
					"command": JSONValue("dub build --compiler=ldc2    (builds the generated offscreen render host)")]);
		steps ~= JSONValue(["cwd": JSONValue(vdir(id)),
				"command": JSONValue("(Library Toolbox reads the source, writes the manifest, and serves the view on 127.0.0.1)")]);
	}
	j["steps"] = JSONValue(steps);
	j["note"] = "The source is fetched at a pinned commit into a sandbox folder. Build commands run the package's own scripts. The demo renders inside Library Toolbox; nothing opens in another window.";
	return j;
}

final class ViewState
{
	string id;
	string label;
	string ecosystem;
	string status = "idle"; /// idle, fetching, installing, building, analyzing, running, failed, stopped
	string message;
	ushort port;
	string url;
	bool stopStatic;
	bool serving;
	bool cancel;
	Pid pid;
	string[] log;
	Manifest manifest;
	string theme; /// current theme id
	int renders;

	JSONValue toJson()
	{
		JSONValue j = JSONValue.emptyObject;
		j["id"] = id;
		j["status"] = status;
		j["message"] = message;
		j["ecosystem"] = ecosystem;
		j["port"] = port;
		j["url"] = url;
		j["sandbox"] = viewSandbox(id);
		j["fetched"] = exists(viewSandbox(id));
		j["theme"] = theme;
		j["renders"] = renders;
		j["themesFrom"] = manifest.themesFrom;
		j["shippedLayout"] = manifest.shippedLayout;
		j["layoutNote"] = manifest.layoutNote;
		j["components"] = manifest.components.length;
		JSONValue[] ts;
		foreach (t; manifest.themes)
		{
			JSONValue o = JSONValue.emptyObject;
			o["id"] = t.id;
			o["name"] = t.name;
			o["mode"] = t.mode;
			o["source"] = t.source;
			JSONValue[] fs;
			foreach (f; t.files)
				fs ~= JSONValue(f);
			o["files"] = JSONValue(fs);
			ts ~= o;
		}
		j["themes"] = JSONValue(ts);
		JSONValue[] l;
		foreach (line; log.length > 80 ? log[$ - 80 .. $] : log)
			l ~= JSONValue(line);
		j["log"] = JSONValue(l);
		return j;
	}

	bool busy()
	{
		return status == "fetching" || status == "installing" || status == "building" || status == "analyzing"
			|| status == "starting";
	}
}

final class DemoViewManager
{
	private Mutex m_;
	private ViewState[string] states_;

	this()
	{
		m_ = new Mutex();
	}

	private ViewState stateOf(string id)
	{
		if (auto s = id in states_)
			return *s;
		auto s = new ViewState();
		s.id = id;
		states_[id] = s;
		return s;
	}

	JSONValue status(string id)
	{
		synchronized (m_)
			return stateOf(id).toJson();
	}

	string start(string id, string label, const DemoView d)
	{
		synchronized (m_)
		{
			auto s = stateOf(id);
			if (s.busy())
				return "the demo view is already " ~ s.status;
			if (s.status == "running")
				return "";
			s.status = "fetching";
			s.message = "";
			s.log = [];
			s.url = "";
			s.cancel = false;
			s.label = label;
			s.ecosystem = d.ecosystem;
		}
		auto dd = d;
		auto t = new Thread({ prepare(id, dd); });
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

	private bool cancelled(string id)
	{
		synchronized (m_)
			return stateOf(id).cancel;
	}

	private static string[] platformCmd(string[] argv)
	{
		version (Windows)
		{
			if (!(argv[0] == "git" || argv[0] == "node" || argv[0] == "dub"))
				return ["cmd.exe", "/d", "/c"] ~ argv;
		}
		return argv;
	}

	private bool step(string id, string[] argv, string cwd)
	{
		addLog(id, "$ " ~ argv.join(" ") ~ "    (in " ~ cwd ~ ")");
		auto logPath = buildPath(viewSandbox(id), "step.log");
		try
		{
			auto f = File(logPath, "w");
			File nul;
			version (Windows)
				nul = File("NUL", "r");
			else
				nul = File("/dev/null", "r");
			auto pid = spawnProcess(platformCmd(argv), nul, f, f, null, Config.suppressConsole, cwd);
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

	private void prepare(string id, const(DemoView) d)
	{
		try
		{
			auto box = viewSandbox(id);
			auto src = vsrc(id);
			auto view = vdir(id);
			mkdirRecurse(box);
			mkdirRecurse(view);
			if (!exists(src))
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
				addLog(id, "Using the source already in the sandbox.");
			if (d.install.length || d.build.length)
			{
				setStatus(id, "installing");
				auto marker = buildPath(box, ".built");
				if (!exists(marker))
				{
					foreach (cmd; d.install)
						if (cmd.strip.length && !step(id, words(cmd), src))
							return;
					setStatus(id, "building");
					foreach (cmd; d.build)
						if (cmd.strip.length && !step(id, words(cmd), src))
							return;
					write(marker, "ok\n");
				}
			}
			if (cancelled(id))
				return;
			setStatus(id, "analyzing");
			string label;
			synchronized (m_)
				label = stateOf(id).label;
			Manifest m;
			m.library = id;
			m.ecosystem = d.ecosystem;
			if (d.ecosystem == "web-components")
				m.components = extractWebComponents(src);
			else
				m.components = extractDuiComponents(src);
			addLog(id, "Manifest: " ~ m.components.length.to!string ~ " components derived from the source.");
			m.shippedLayout = detectShippedLayout(src, m.layoutNote);

			auto tf = readThemesFile(src);
			if (tf.found)
			{
				m.themes = tf.themes;
				m.themesFrom = "themes-file";
				addLog(id, "Themes: read " ~ tf.path ~ " (" ~ tf.themes.length.to!string ~ ").");
				foreach (e; tf.errors)
					addLog(id, "  " ~ e);
				if (tf.layout.length)
				{
					m.shippedLayout = true;
					m.layoutNote = "themes file names the demo layout " ~ tf.layout;
				}
			}
			else if (d.ecosystem == "web-components")
			{
				m.themes = detectWebThemes(src);
				m.themesFrom = m.themes.length ? "detected" : "";
			}
			else
			{
				string from;
				m.themes = extractDuiThemes(src, view, from);
				m.themesFrom = from;
			}
			if (!m.themes.length)
			{
				m.themes = fallbackThemes();
				m.themesFrom = "fallback";
				addLog(id, "Themes: none shipped or detected; using the Library Toolbox light and dark themes.");
			}
			else
				addLog(id, "Themes: " ~ m.themes.length.to!string ~ " (" ~ m.themesFrom ~ ").");
			if (m.themesFrom == "fallback" || d.ecosystem == "web-components")
			{
				mkdirRecurse(buildPath(view, "themes"));
				write(buildPath(view, "themes", "lt-light.css"), fallbackLightCss);
				write(buildPath(view, "themes", "lt-dark.css"), fallbackDarkCss);
			}
			// keep originals of every style file so edits can be reverted
			foreach (t; m.themes)
				foreach (f; t.files)
					saveOriginal(id, f);
			writeThemeCss(id, m);
			write(buildPath(view, "manifest.kdl"), manifestKdl(m));

			if (d.ecosystem == "web-components")
				write(buildPath(view, "index.html"), webDemoHtml(m, d, label));
			else
			{
				auto host = buildPath(view, "host");
				mkdirRecurse(buildPath(host, "source"));
				write(buildPath(host, "source", "app.d"), duiHostSource(m, label));
				write(buildPath(host, "dub.sdl"), duiHostDubSdl(src));
				setStatus(id, "building");
				if (!step(id, ["dub", "build", "--compiler=ldc2"], host))
					return;
			}
			synchronized (m_)
			{
				auto s = stateOf(id);
				s.manifest = m;
				s.theme = m.themes.length ? m.themes[0].id : "";
			}
			if (d.ecosystem == "dui")
			{
				string theme;
				synchronized (m_)
					theme = stateOf(id).theme;
				auto err = renderDui(id, theme);
				if (err.length)
				{
					setStatus(id, "failed", err);
					return;
				}
			}
			setStatus(id, "starting");
			auto port = freePort();
			ViewState s;
			synchronized (m_)
			{
				s = stateOf(id);
				s.port = port;
				s.stopStatic = false;
				s.serving = true;
			}
			auto th = new Thread({ serveView(box, port, s, m_); });
			th.isDaemon = true;
			th.start();
			auto deadline = MonoTime.currTime + dur!"seconds"(10);
			while (MonoTime.currTime < deadline)
			{
				Thread.sleep(dur!"msecs"(100));
				if (portOpen(port))
					break;
			}
			synchronized (m_)
			{
				auto st = stateOf(id);
				if (st.cancel)
					return;
				st.status = "running";
				st.url = "http://127.0.0.1:" ~ port.to!string ~ "/view/"
					~ (d.ecosystem == "dui" ? "render.png" : "index.html");
			}
		}
		catch (Throwable e)
			setStatus(id, "failed", e.msg);
	}

	private string stylePath(string id, string rel)
	{
		if (rel.startsWith("library-toolbox/"))
			return buildPath(vdir(id), rel["library-toolbox/".length .. $].replace("/", dirSeparator));
		return buildPath(vsrc(id), rel.replace("/", dirSeparator));
	}

	private string originalPath(string id, string rel)
	{
		return buildPath(vdir(id), "original", rel.replace("/", dirSeparator).replace(":", "_"));
	}

	private void saveOriginal(string id, string rel)
	{
		if (!safeRel(rel))
			return;
		auto o = originalPath(id, rel);
		if (exists(o))
			return;
		auto p = stylePath(id, rel);
		if (!exists(p))
			return;
		mkdirRecurse(dirName(o));
		copy(p, o);
	}

	/// Write view/theme-<id>.css for each theme: imports of its style files (web only).
	private void writeThemeCss(string id, const Manifest m)
	{
		auto view = vdir(id);
		foreach (t; m.themes)
		{
			string css = "/* Library Toolbox theme " ~ t.id ~ " */\n";
			if (t.source == "fallback")
				css ~= "@import url(\"" ~ (t.mode == "dark" ? "themes/lt-dark.css" : "themes/lt-light.css") ~ "\");\n";
			else
				foreach (f; t.files)
				{
					if (f.startsWith("library-toolbox/"))
						css ~= "@import url(\"" ~ f["library-toolbox/".length .. $] ~ "\");\n";
					else
						css ~= "@import url(\"../src/" ~ f ~ "\");\n";
				}
			string safe = t.id;
			write(buildPath(view, "theme-" ~ safe ~ ".css"), css);
		}
	}

	private const(ThemeDef)* findTheme(const ViewState s, string theme)
	{
		foreach (ref t; s.manifest.themes)
			if (t.id == theme)
				return &t;
		return null;
	}

	/// Files of one theme with their contents.
	JSONValue styleFiles(string id, string theme, out string error)
	{
		synchronized (m_)
		{
			auto s = stateOf(id);
			if (s.status != "running")
			{
				error = "the demo view is not running";
				return JSONValue(null);
			}
			if (!theme.length)
				theme = s.theme;
			auto t = findTheme(s, theme);
			if (t is null)
			{
				error = "no theme " ~ theme;
				return JSONValue(null);
			}
			JSONValue[] fs;
			foreach (f; t.files)
			{
				JSONValue o = JSONValue.emptyObject;
				o["path"] = f;
				auto p = stylePath(id, f);
				string text;
				try
					text = exists(p) ? readText(p) : "";
				catch (Exception)
					text = "";
				o["text"] = text;
				auto lang = extension(f).toLower;
				o["language"] = lang == ".css" || lang == ".scss" ? "css" : (lang == ".kdl" ? "kdl" : "text");
				auto orig = originalPath(id, f);
				o["edited"] = exists(orig) && exists(p) && readText(orig) != text;
				fs ~= o;
			}
			JSONValue j = JSONValue.emptyObject;
			j["theme"] = theme;
			j["files"] = JSONValue(fs);
			return j;
		}
	}

	private bool fileInTheme(const ViewState s, string file)
	{
		foreach (t; s.manifest.themes)
			if (t.files.canFind(file))
				return true;
		return false;
	}

	/// Save an edited style file inside the sandbox. For DUI, render again.
	string saveStyle(string id, string file, string text, bool revert)
	{
		string eco;
		string theme;
		synchronized (m_)
		{
			auto s = stateOf(id);
			if (s.status != "running")
				return "the demo view is not running";
			if (!safeRel(file) || !fileInTheme(s, file))
				return "that file is not a style file of this library's themes";
			eco = s.ecosystem;
			theme = s.theme;
		}
		auto p = stylePath(id, file);
		try
		{
			if (revert)
			{
				auto o = originalPath(id, file);
				if (exists(o))
					copy(o, p);
			}
			else
			{
				if (text.length > 512 * 1024)
					return "the style file is too large";
				mkdirRecurse(dirName(p));
				write(p, text);
			}
		}
		catch (Exception e)
			return "could not write " ~ file ~ ": " ~ e.msg;
		addLog(id, (revert ? "Reverted " : "Saved ") ~ file ~ ".");
		if (eco == "dui")
			return renderDui(id, theme);
		return "";
	}

	/// Select a theme. For DUI, render again.
	string setTheme(string id, string theme)
	{
		string eco;
		synchronized (m_)
		{
			auto s = stateOf(id);
			if (s.status != "running")
				return "the demo view is not running";
			if (findTheme(s, theme) is null)
				return "no theme " ~ theme;
			s.theme = theme;
			eco = s.ecosystem;
		}
		if (eco == "dui")
			return renderDui(id, theme);
		return "";
	}

	private string renderDui(string id, string theme)
	{
		string mode = theme == "dark" ? "dark" : "light";
		string file;
		synchronized (m_)
		{
			auto s = stateOf(id);
			auto t = findTheme(s, theme);
			if (t !is null)
			{
				if (t.mode.length)
					mode = t.mode;
				if (t.files.length)
					file = t.files[0];
			}
		}
		auto view = vdir(id);
		auto host = buildPath(view, "host");
		version (Windows)
			auto exe = buildPath(host, "lt-dui-host.exe");
		else
			auto exe = buildPath(host, "lt-dui-host");
		auto themePath = file.length ? stylePath(id, file) : buildPath(view, "themes", mode ~ ".kdl");
		auto outPng = buildPath(view, "render.png");
		auto logPath = buildPath(view, "render.log");
		try
		{
			auto f = File(logPath, "w");
			File nul;
			version (Windows)
				nul = File("NUL", "r");
			else
				nul = File("/dev/null", "r");
			auto pid = spawnProcess([exe, mode, themePath, outPng, "900"], nul, f, f, null, Config.suppressConsole, host);
			auto t = wait(pid);
			f.close();
			if (t != 0)
				return "the DUI render host exited with " ~ t.to!string ~ (exists(logPath) ? ": " ~ readText(logPath) : "");
		}
		catch (Exception e)
			return "could not run the DUI render host: " ~ e.msg;
		synchronized (m_)
			stateOf(id).renders++;
		addLog(id, "Rendered the DUI components with theme " ~ theme ~ ".");
		return "";
	}

	/// The current DUI render as a data URL, so the app can show it without relaxing its image policy.
	JSONValue renderImage(string id, out string error)
	{
		auto p = buildPath(vdir(id), "render.png");
		if (!exists(p))
		{
			error = "no render yet";
			return JSONValue(null);
		}
		auto bytes = cast(ubyte[]) read(p);
		JSONValue j = JSONValue.emptyObject;
		j["png"] = "data:image/png;base64," ~ Base64.encode(bytes).idup;
		synchronized (m_)
		{
			j["theme"] = stateOf(id).theme;
			j["renders"] = stateOf(id).renders;
		}
		return j;
	}

	JSONValue manifestJson(string id, out string error)
	{
		auto p = buildPath(vdir(id), "manifest.kdl");
		if (!exists(p))
		{
			error = "no manifest yet";
			return JSONValue(null);
		}
		JSONValue j = JSONValue.emptyObject;
		j["kdl"] = readText(p);
		synchronized (m_)
		{
			JSONValue[] cs;
			foreach (c; stateOf(id).manifest.components)
			{
				JSONValue o = JSONValue.emptyObject;
				o["name"] = c.name;
				o["tag"] = c.tag;
				o["props"] = c.props.length;
				o["renderable"] = c.renderable;
				cs ~= o;
			}
			j["components"] = JSONValue(cs);
		}
		return j;
	}

	JSONValue stop(string id)
	{
		Pid p;
		synchronized (m_)
		{
			auto s = stateOf(id);
			p = s.pid;
			s.stopStatic = true;
			s.cancel = true;
			if (s.status != "idle")
			{
				s.status = "stopped";
				s.message = "Stopped.";
				s.url = "";
			}
		}
		return status(id);
	}

	JSONValue cleanup(string id)
	{
		stop(id);
		Thread.sleep(dur!"msecs"(700));
		auto box = viewSandbox(id);
		string problem;
		if (exists(box))
		{
			try
			{
				version (Windows)
				{
					import std.path : absolutePath;

					removeTreeWindows("\\\\?\\" ~ absolutePath(box).replace("/", "\\"));
				}
				else
					rmdirRecurse(box);
			}
			catch (Throwable e)
				problem = "could not remove " ~ box ~ ": " ~ e.msg;
		}
		synchronized (m_)
		{
			auto s = stateOf(id);
			s.status = "idle";
			s.message = problem.length ? problem : "Removed " ~ box ~ ".";
			s.log = [];
			s.manifest = Manifest.init;
			s.url = "";
		}
		return status(id);
	}

	void stopAll()
	{
		synchronized (m_)
			foreach (id, s; states_)
				s.stopStatic = true;
	}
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

/// Static file server for the sandbox folder, bound to 127.0.0.1.
private void serveView(string root, ushort port, ViewState s, Mutex m)
{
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
			if (path.length == 0 || path.canFind("..") || path.canFind('\\') || path.canFind(':')
					|| path.canFind("/.git/") || path.canFind("/original/"))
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
		return "text/html; charset=utf-8";
	case ".js":
	case ".mjs":
		return "text/javascript; charset=utf-8";
	case ".css":
		return "text/css; charset=utf-8";
	case ".json":
	case ".map":
		return "application/json";
	case ".svg":
		return "image/svg+xml";
	case ".png":
		return "image/png";
	case ".woff2":
		return "font/woff2";
	case ".woff":
		return "font/woff";
	case ".ttf":
		return "font/ttf";
	case ".kdl":
		return "text/plain; charset=utf-8";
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


version (unittest)
private string utDir(string name)
{
	import std.file : tempDir;
	import std.process : thisProcessID;

	auto d = buildPath(tempDir(), "lt-demoview-ut-" ~ thisProcessID.to!string ~ "-" ~ name);
	if (exists(d))
		rmdirRecurse(d);
	mkdirRecurse(d);
	return d;
}

unittest
{
	// Lit web components: tags, props, defaults, and slots come from the source.
	auto d = utDir("web");
	mkdirRecurse(buildPath(d, "src", "components"));
	write(buildPath(d, "src", "components", "x-button.ts"), q"{
import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';

/** A pressable button. */
@customElement('x-button')
export class XButton extends LitElement {
  @property({ type: String }) variant = 'primary';
  @property({ type: Boolean, reflect: true }) disabled = false;
  @property({ type: Number }) count = 3;
  render() { return htmlBT<button><slot></slot><slot name="icon"></slot></button>; }
}
}");
	auto cs = extractWebComponents(d);
	assert(cs.length == 1, cs.length.to!string);
	assert(cs[0].tag == "x-button");
	assert(cs[0].name == "XButton");
	assert(cs[0].props.length == 3);
	assert(cs[0].props[0].name == "variant" && cs[0].props[0].default_ == "'primary'");
	assert(cs[0].props[1].name == "disabled");
	assert(cs[0].doc.canFind("pressable"));
	rmdirRecurse(d);
}

unittest
{
	// Themes detected from CSS selectors, and the optional themes file wins when present.
	auto d = utDir("themes");
	mkdirRecurse(buildPath(d, "src"));
	write(buildPath(d, "src", "themes.css"),
		"[data-x-theme=\"ocean\"] { --a: 1; }\n[data-x-theme='forest'] { --a: 2; }\n.dark { --a: 3; }\n");
	auto ts = detectWebThemes(d);
	string[] ids;
	foreach (t; ts)
		ids ~= t.id;
	assert(ids.canFind("ocean") && ids.canFind("forest") && ids.canFind("dark"), ids.join(","));
	auto tf = readThemesFile(d);
	assert(!tf.found);
	write(buildPath(d, "library-toolbox.themes.kdl"),
		"themes {\n    theme \"night\" name=\"Night\" mode=\"dark\" attribute=\"data-x-theme\" value=\"night\" {\n"
			~ "        file \"src/themes.css\"\n        file \"../outside.css\"\n    }\n    layout \"demo/index.html\"\n}\n");
	tf = readThemesFile(d);
	assert(tf.found && tf.themes.length == 1);
	assert(tf.themes[0].id == "night" && tf.themes[0].mode == "dark" && tf.themes[0].name == "Night");
	assert(tf.themes[0].files == ["src/themes.css"]);
	assert(tf.errors.length == 1);
	assert(tf.layout == "demo/index.html");
	rmdirRecurse(d);
}

unittest
{
	// Fallback themes and path safety.
	auto fb = fallbackThemes();
	assert(fb.length == 2 && fb[0].mode == "light" && fb[1].mode == "dark");
	assert(fb[0].source == "fallback");
	assert(safeRel("src/a.css"));
	assert(!safeRel("../a.css") && !safeRel("/a.css") && !safeRel("C:/a.css"));
}

unittest
{
	// Demo view recipes must pin a commit and use allowed programs.
	import libtoolbox.model : DemoView;

	DemoView d;
	d.present = true;
	d.ecosystem = "web-components";
	d.repo = "https://github.com/owner/lib.git";
	d.ref_ = "main";
	assert(validateView(d).length > 0);
	d.ref_ = "43fa52ca0832bd015badf9193b25412e0aa5c12f";
	assert(validateView(d).length == 0, validateView(d));
	d.install = ["curl https://example.com"];
	assert(validateView(d).length > 0);
	d.install = [];
	d.ecosystem = "qt";
	assert(validateView(d).length > 0);
}

unittest
{
	// extractDuiComponents supports both legacy components.d and v0.2.0 5-package layout (ignoring package.d).
	auto d = utDir("dui-v020");
	mkdirRecurse(buildPath(d, "source", "dui", "controls"));
	mkdirRecurse(buildPath(d, "source", "dui", "display"));
	write(buildPath(d, "source", "dui", "controls", "package.d"),
		"module dui.controls;\nWidget IgnoredPkgWidget()\n{\n}\n");
	write(buildPath(d, "source", "dui", "controls", "button.d"),
		"module dui.controls.button;\n/// A button.\nWidget StyledButton(string label = \"\")\n{\n}\n");
	write(buildPath(d, "source", "dui", "display", "badge.d"),
		"module dui.display.badge;\n/// A badge.\nWidget Badge(string text = \"\")\n{\n}\n");
	auto cs = extractDuiComponents(d);
	string[] names;
	foreach (c; cs)
		names ~= c.name;
	assert(names.canFind("StyledButton"), names.join(","));
	assert(names.canFind("Badge"), names.join(","));
	assert(!names.canFind("IgnoredPkgWidget"), names.join(","));
	rmdirRecurse(d);

	auto legacy = utDir("dui-legacy");
	mkdirRecurse(buildPath(legacy, "source", "dui"));
	write(buildPath(legacy, "source", "dui", "components.d"),
		"module dui.components;\nWidget LegacyCard(string title = \"\")\n{\n}\n");
	auto lcs = extractDuiComponents(legacy);
	assert(lcs.length == 1 && lcs[0].name == "LegacyCard");
	rmdirRecurse(legacy);
}
