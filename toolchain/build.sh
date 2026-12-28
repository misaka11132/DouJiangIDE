#!/usr/bin/env bash
# Rebuild 4 isolated CLI tools. Uses Emscripten 3.1.69 / clang 19.
set -euo pipefail
to="$(cd "$(dirname "$0")" && pwd)"
W=$(mktemp -d)
mkdir -p "$W/include" "$W/work"
ln -s "$(realpath "$BOOST_ROOT/boost")" "$W/include/boost"
(cd "$to/source";sha256sum -c SHA256SUMS)
tar -xf "$to"/source/*orig.tar.xz --strip-components=1 -C "$W/work"
echo "Build logs in $W"
cd "$W/work"
./configure --prefix=/opt/dj --disable-ucsim --disable-sdbinutils --disable-sdcdb --disable-packihx --disable-device-lib --disable-non-free $(./configure --help | awk '/--disable-.*-port / && !/mcs51/{print $1}') CXXFLAGS="-O1 -isystem $W/include" CFLAGS="-O1"
sed -i -e 's/^#define SIZEOF_LONG 8/#define SIZEOF_LONG 4/g' -e '/^#define HAVE_\(BACKTRACE_SYMBOLS_FD\|SETRLIMIT\) /d' sdccconf.h support/cpp/auto-host.h
target(){
key=$1
path=$2
tag=$3
f="-Os -fno-strict-aliasing -Wno-error=implicit-function-declaration -Wno-error=incompatible-function-pointer-types -Wno-error=int-conversion -Wno-error=incompatible-pointer-types"
cflags="$f"
if [ "$key" = DJcpp ];then cflags="$f -Dfopen_unlocked=fopen -Dfdopen_unlocked=fdopen -Dfreopen_unlocked=freopen";fi
case "$key" in
 DJas) cflags="$f -DSDCDB -DNOICE -DINDEXLIB -I. -I../asxxsrc -I../../support/util";;
 DJld) cflags="$f -DINDEXLIB -DUNIX -I.";;
 DJcc) cflags="$f -DSDCC_SUB_VERSION_STR=\\\"0\\\"";;
esac
make -j4 -C "$path" $tag EXEEXT=.js CC=emcc CPP='emcc -E' CXX=em++ AR=emar RANLIB=emranlib CFLAGS="$cflags" CXXFLAGS="-Os -std=c++14 -isystem $W/include -fno-strict-aliasing" LDFLAGS="-Os -sMODULARIZE=1 -sEXPORT_NAME=$key -sENVIRONMENT=worker -sALLOW_MEMORY_GROWTH -sSTACK_SIZE=4MB -sINITIAL_MEMORY=16777216 -sEXPORTED_RUNTIME_METHODS=FS,callMain -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 -sFORCE_FILESYSTEM -sSINGLE_FILE=1 -sEMULATE_FUNCTION_POINTER_CASTS" > "../new$key.log" 2>&1
}
(cd src; bison -d -o SDCCy.c SDCC.y; flex -8 -f -t SDCC.lex > SDCClex.c)
target DJcc src all
target DJas sdas/as8051 all
target DJld sdas/linksrc sdcc-ld8051
mkdir -p support/cpp/dj
cd support/cpp/dj
src=../../sdbinutils/libiberty
echo "#define HAVE_STRING_H 1" >config.h
emcc -I. -DHAVE_MEMCPY -DHAVE_MEMSET -DSTDC_HEADERS -DHAVE_STDINT_H -DHAVE_STRERROR -Os -DHAVE_STDLIB_H -DHAVE_STRING_H -DHAVE_UNISTD_H -DHAVE_SYS_PARAM_H -DHAVE_SYS_STAT_H -DHAVE_SYS_TYPES_H -DHAVE_GETCWD -DHAVE_LIMITS_H -I$src/../include -c $src/{xmalloc,xexit,xstrdup,concat,getpwd,hex,filename_cmp,lbasename,safe-ctype,obstack,xstrerror,md5,xmemdup,hashtab}.c
emar rcs ../djlib.a *.o
cd ../../..
target DJcpp support/cpp 'all LIBIBERTY=djlib.a'
cp bin/*.js "$to/bin/"
