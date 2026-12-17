#!/usr/bin/perl
# serve.pl — minimal static file server for local testing of the IDE.
# Usage: perl serve.pl [port] [root]
use strict; use warnings;
use IO::Socket::INET;

my $port = shift // 8099;
my $root = shift // '.';

my %MIME = (
  html => 'text/html; charset=utf-8',
  js   => 'text/javascript; charset=utf-8',
  mjs  => 'text/javascript; charset=utf-8',
  css  => 'text/css; charset=utf-8',
  json => 'application/json; charset=utf-8',
  it   => 'text/plain; charset=utf-8',
  txt  => 'text/plain; charset=utf-8',
  svg  => 'image/svg+xml',
  ico  => 'image/x-icon',
);

my $srv = IO::Socket::INET->new(
  LocalAddr => '127.0.0.1', LocalPort => $port, Listen => 16,
  ReuseAddr => 1, Proto => 'tcp',
) or die "listen: $!\n";
print "serving $root on http://127.0.0.1:$port/\n";

$| = 1;
while (my $c = $srv->accept) {
  my $req = <$c>;
  next unless defined $req;
  while (my $h = <$c>) { last if $h =~ /^\r?\n$/ }
  my ($path) = $req =~ m{^[A-Z]+\s+(\S+)};
  $path = '/' unless defined $path;
  $path =~ s/\?.*$//;
  $path =~ s/%([0-9A-Fa-f]{2})/chr(hex($1))/ge;
  $path = '/index.html' if $path eq '/';
  my $full = "$root$path";
  $full =~ s{/\.\./}{/}g;
  if (-d $full) { $full .= '/index.html' }
  if (-f $full) {
    open my $fh, '<:raw', $full or next;
    local $/; my $body = <$fh>; close $fh;
    my ($ext) = $full =~ /\.([A-Za-z0-9]+)$/;
    my $type = $MIME{lc($ext // '')} // 'application/octet-stream';
    print $c "HTTP/1.1 200 OK\r\nContent-Type: $type\r\n"
      . "Content-Length: " . length($body) . "\r\n"
      . "Cache-Control: no-store\r\nConnection: close\r\n\r\n";
    print $c $body;
  } else {
    my $msg = "404 not found: $path\n";
    print $c "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\n"
      . "Content-Length: " . length($msg) . "\r\nConnection: close\r\n\r\n$msg";
  }
  close $c;
}
