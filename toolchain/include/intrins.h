#ifndef DJ_INTRINS_H
#define DJ_INTRINS_H
#define _nop_() __asm__("nop")
static inline unsigned char dj_rol8(unsigned char x, unsigned char n) {
    n &= 7; return (unsigned char)((x << n) | (x >> ((8-n)&7)));
}
static inline unsigned int dj_rol16(unsigned int x, unsigned char n) {
    n &= 15; return (x << n) | (x >> ((16-n)&15));
}
#define _crol_(v,n) dj_rol8((v),(n))
#define _cror_(v,n) dj_rol8((v),-(n))
#define _irol_(v,n) dj_rol16((v),(n))
#define _iror_(v,n) dj_rol16((v),-(n))
#endif
