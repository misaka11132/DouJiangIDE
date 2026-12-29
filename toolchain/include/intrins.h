// SPDX-License-Identifier: GPL-3.0-or-later
// DouJiang IDE: Keil C51 <intrins.h> compatibility for SDCC MCS-51.
#ifndef DJ_INTRINS_H
#define DJ_INTRINS_H
#define _nop_() __asm__("nop")
inline unsigned char dj_rol8(unsigned char x, unsigned char n) {
    n &= 7;
    return (unsigned char)((x << n) | (x >> ((8 - n) & 7)));
}
inline unsigned char dj_ror8(unsigned char x, unsigned char n) {
    n &= 7;
    return (unsigned char)((x >> n) | (x << ((8 - n) & 7)));
}
inline unsigned int dj_rol16(unsigned int x, unsigned char n) {
    n &= 15;
    return (x << n) | (x >> ((16 - n) & 15));
}
inline unsigned int dj_ror16(unsigned int x, unsigned char n) {
    n &= 15;
    return (x >> n) | (x << ((16 - n) & 15));
}
inline unsigned long dj_rol32(unsigned long x, unsigned char n) {
    n &= 31;
    return (x << n) | (x >> ((32 - n) & 31));
}
inline unsigned long dj_ror32(unsigned long x, unsigned char n) {
    n &= 31;
    return (x >> n) | (x << ((32 - n) & 31));
}
#define _crol_(v, n) dj_rol8((v), (n))
#define _cror_(v, n) dj_ror8((v), (n))
#define _irol_(v, n) dj_rol16((v), (n))
#define _iror_(v, n) dj_ror16((v), (n))
#define _lrol_(v, n) dj_rol32((v), (n))
#define _lror_(v, n) dj_ror32((v), (n))
#define _testbit_(b) ((b) ? ((b) = 0, (__bit)1) : (__bit)0)
#endif
