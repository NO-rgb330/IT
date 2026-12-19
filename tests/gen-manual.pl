#!/usr/bin/perl
# gen-manual.pl — regenerate src/docs/it-manual.js from it-lang.txt.
#
# The manual is used twice: shipped into the virtual filesystem (so
# `cat it-lang.txt` works) and shown by Help > IT Language Reference. Keeping a
# hand-edited copy in JS drifted silently, so the .js file is now generated.
#
#   perl tests/gen-manual.pl it/it-lang.txt src/docs/it-manual.js
#
# A JS module is used rather than fetch() because the IDE must work from
# file:// as well as from GitHub Pages, and fetch() is blocked on file://.

use strict;
use warnings;

my $src = shift or die "usage: gen-manual.pl <it-lang.txt> <out.js>\n";
my $out = shift or die "usage: gen-manual.pl <it-lang.txt> <out.js>\n";

open my $in, '<:raw', $src or die "cannot read $src: $!\n";
my $text = do { local $/; <$in> };
close $in;

# Normalise line endings only. The body must stay byte-identical to the source
# so tests/manual.js can compare the two exactly.
$text =~ s/\r\n/\n/g;

# Inside a JS template literal only backtick, backslash and "${" are special.
# Escaping must not touch U+2026 or any other non-ASCII byte: rewriting every
# backslash indiscriminately would corrupt multibyte sequences.
$text =~ s/\\/\\\\/g;      # existing backslashes
$text =~ s/`/\\`/g;        # backticks would end the literal early
$text =~ s/\$\{/\\\${/g;   # "${" would start a substitution

open my $fh, '>:raw', $out or die "cannot write $out: $!\n";
# ":raw" keeps the UTF-8 bytes untouched so the manual round-trips exactly.
print $fh "// GENERATED FILE - do not edit by hand.\n";
print $fh "// Source: it/it-lang.txt   Regenerate with: perl tests/gen-manual.pl\n";
print $fh "// tests/manual.js fails if this file goes stale.\n\n";
print $fh "export const IT_MANUAL = `$text`;\n";
close $fh;

my $lines = () = $text =~ /\n/g;
print "wrote $out from $src ($lines lines)\n";
