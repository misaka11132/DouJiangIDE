// SPDX-License-Identifier: GPL-3.0-or-later
// DouJiang IDE: Keil C51 <absacc.h> compatibility for SDCC MCS-51.
#ifndef DJ_ABSACC_H
#define DJ_ABSACC_H
#define CBYTE ((const unsigned char __code *)0)
#define CWORD ((const unsigned int __code *)0)
#define DBYTE ((volatile unsigned char __data *)0)
#define DWORD ((volatile unsigned int __data *)0)
#define PBYTE ((volatile unsigned char __pdata *)0)
#define PWORD ((volatile unsigned int __pdata *)0)
#define XBYTE ((volatile unsigned char __xdata *)0)
#define XWORD ((volatile unsigned int __xdata *)0)
#define CVAR(object, addr) (*((const object __code *)(addr)))
#define DVAR(object, addr) (*((volatile object __data *)(addr)))
#define PVAR(object, addr) (*((volatile object __pdata *)(addr)))
#define XVAR(object, addr) (*((volatile object __xdata *)(addr)))
#define CARRAY(object, base) ((const object __code *)(base))
#define DARRAY(object, base) ((volatile object __data *)(base))
#define PARRAY(object, base) ((volatile object __pdata *)(base))
#define XARRAY(object, base) ((volatile object __xdata *)(base))
#endif
