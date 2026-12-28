"""Emulate just the 8052 firmware, not the proprietary STC boot ROM or USB."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess, sys, re
# Run tests/compile.mjs with output file arguments to produce the fixture.
firmware=Path(sys.argv[1]).resolve()
protocol=(Path(__file__).parent.parent/'entry/src/main/ets/isp/Stc.ts').read_text()
key=bytes(int(n,0) for n in re.search(r'SOFT_ISP: number\[\] = \[([^]]+)\]',protocol)[1].split(','))
assert len(key)==8
with TemporaryDirectory() as d:
    data=Path(d)/'serial.bin'
    for name, stream, reset in [
        ('ordinary serial data',b'\0\x01\x7f'*6,False),
        ('short trigger',key[:-1],False),
        ('one wrong byte',key[:3]+b'\x00'+key[4:],False),
        ('complete trigger',key,True),
        ('restart after noise',b'\x00'+key[:3]+key,True),
    ]:
        data.write_bytes(stream)
        reply=Path(d)/'reply.bin'
        reply.write_bytes(b'')
        result=subprocess.run(['s51','-q','-t','C52','-X','11.0592M','-S','in='+str(data)+',out='+str(reply),'-c','-',str(firmware)],
            input='uart0_check_often=1\nstep 105000\nds 0x98 0x99\nds 0xa0 0xa0\nds 0xe7 0xe7\nquit\n',
            capture_output=True,text=True,timeout=6,check=True).stdout
        assert '0xa0 fe' in result,result
        assert ('0xe7 60' if reset else '0xe7 00') in result,result
        assert ('0x98 00' if reset else '0x98 50') in result,result
        assert reply.read_bytes()==(b'\xa5\x5a' if reset else b''),reply.read_bytes()
        print('PASS 8052 UART',name, 'P2=FE, ISP_CONTR='+('60' if reset else '00'))
