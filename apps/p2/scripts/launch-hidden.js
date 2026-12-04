// Windows Script Host is a GUI executable, so Explorer never allocates a terminal for this shortcut.
var args = WScript.Arguments;
var quoted = [];
for (var i = 1; i < args.length; i++) {
	quoted.push('"' + args.Item(i).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1") + '"');
}
var directory = new ActiveXObject("WScript.Shell").CurrentDirectory;
new ActiveXObject("Shell.Application").ShellExecute(args.Item(0), quoted.join(" "), directory, "open", 0);
