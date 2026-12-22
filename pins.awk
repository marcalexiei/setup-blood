# Prints the value of each `toolchain: "..."` in a Blood manifest, skipping `//` comments.
{
  line = ""
  quoted = 0
  for (i = 1; i <= length($0); i++) {
    c = substr($0, i, 1)
    if (!quoted && c == "/" && substr($0, i + 1, 1) == "/") break
    if (quoted && c == "\\") {
      line = line c substr($0, i + 1, 1)
      i++
      continue
    }
    if (c == "\"") quoted = !quoted
    line = line c
  }
  while (match(line, /(^|[^A-Za-z0-9_])toolchain[ \t]*:[ \t]*"[^"]*"/)) {
    pin = substr(line, RSTART, RLENGTH)
    sub(/^[^"]*"/, "", pin)
    sub(/"$/, "", pin)
    print pin
    line = substr(line, RSTART + RLENGTH)
  }
}
