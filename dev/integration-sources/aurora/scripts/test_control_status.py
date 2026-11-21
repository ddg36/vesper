import sys, asyncio
sys.path.insert(0, 'src')
import tools.vesper_bridge

res = asyncio.run(tools.vesper_bridge.aurora_control_status({}, {}))
print("aurora_control_status result:", res)
