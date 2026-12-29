#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Offline checks for this project, its optional Git archive tags and local build outputs."""
import argparse
import hashlib
import io
import json
import re
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / 'entry/src/main/resources/rawfile'


def require(test, why):
    if not test:
        raise ValueError(why)


def read(path):
    return (ROOT / path).read_text(encoding='utf-8-sig')


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def check_project():
    app = json.loads(read('AppScope/app.json5'))['app']
    version = app['versionName']
    require(app['bundleName'] == 'com.doujiang.ide', '请核对包名和草稿迁移方案')
    require(isinstance(app['versionCode'], int) and app['versionCode'] > 10000, '升级版本码必须高于已上架的 10000')
    require(re.fullmatch(r'\d+\.\d+\.\d+', version), '版本号格式异常')
    for f in ('oh-package.json5', 'entry/oh-package.json5', 'web/package.json', 'web/package-lock.json'):
        obj = json.loads(read(f))
        require(obj['version'] == version, f + ' 版本不匹配')
        if f.endswith('lock.json'):
            require(obj['packages']['']['version'] == version, '前端锁文件的根包版本不匹配')
    require('__APP_VERSION__' in read('web/build.mjs'), '请保留构建期版本自动注入')
    require("豆浆IDE ' + __APP_VERSION__ + ' · C51" in read('web/app.js'), '请使用自动注入版本更新关于窗口')
    page = read(RAW / 'index.html')
    require('IDE ' + version + ' ' in page and '@@ENGINE@@' not in page, '请重建内置网页')
    notice = read('THIRD_PARTY.txt')
    require('DouJiang IDE ' + version + '\n' in notice, '请同步许可文件的应用版本')
    require(read(RAW / 'THIRD_PARTY.txt').startswith(notice), '请重建内置开源许可')
    folder = ROOT / 'toolchain/source'
    for line in read(folder / 'SHA256SUMS').splitlines():
        sha, name = line.split('  ', 1)
        require(Path(name).name == name, '工具链清单路径异常')
        require(digest((folder / name).read_bytes()) == sha, name + ' 校验失败')
    print('OK', app['bundleName'], version, app['versionCode'], '版本、资源与 SDCC 源码')
    return app


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def check_history():
    previous = None
    for row in json.loads(read('docs/history.json')):
        tag = row['tag']
        ref = 'refs/tags/' + tag
        commit = git('rev-parse', '--verify', ref + '^{commit}').decode().strip()
        require(commit == row['commit'], tag + ' 指向不同的提交')
        if previous:
            git('merge-base', '--is-ancestor', previous, commit)
        files = {}
        data = git('archive', '--format=tar', commit)
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:') as archive:
            for entry in archive:
                if entry.isdir():
                    continue
                require(entry.isfile(), '存档含非普通文件 ' + entry.name)
                files[entry.name] = digest(archive.extractfile(entry).read())
        table = ''.join(f'{sha}  {path}\n' for path, sha in sorted(files.items()))
        require(len(files) == row['files'] and digest(table.encode()) == row['tree_sha256'],
                tag + ' 文件清单与归档不一致')
        previous = commit
        print('OK', tag, commit[:10], len(files), 'files')


def check_hap(pkg, app):
    require(pkg.testzip() is None, 'HAP 压缩数据损坏')
    actual = json.loads(pkg.read('module.json'))['app']
    for name in ('bundleName', 'versionName', 'versionCode'):
        require(actual[name] == app[name], 'HAP 元数据不匹配 ' + name)
    for name in ('index.html', 'THIRD_PARTY.txt'):
        require(pkg.read('resources/rawfile/' + name) == (RAW / name).read_bytes(), '资源不匹配 ' + name)


def check_build(path, app):
    with zipfile.ZipFile(path) as z:
        if path.suffix.lower() == '.app':
            names = [n for n in z.namelist() if n.endswith('.hap')]
            require(len(names) == 1, '应有一个 entry 模块')
            with zipfile.ZipFile(io.BytesIO(z.read(names[0]))) as hap:
                check_hap(hap, app)
        else:
            check_hap(z, app)
    print('OK', path.name, '版本与内置资源一致，未检查签名')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--history', action='store_true', help='核对七个历史标签，需完整 Git 仓库')
    cli.add_argument('packages', nargs='*', type=Path, help='可选的本地 HAP 或 APP 文件路径')
    args = cli.parse_args()
    app = check_project()
    if args.history:
        check_history()
    for path in args.packages:
        check_build(path, app)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError,
            zipfile.BadZipFile, tarfile.TarError) as exc:
        sys.exit('检查失败 ' + str(exc))
