import requests
import json

# 测试首页
print("1. 测试首页:")
response = requests.get('http://localhost:5000/')
print(f"   状态码: {response.status_code}")
print(f"   响应: {json.dumps(response.json(), indent=2, ensure_ascii=False)}")

print("\n2. 测试数据统计:")
response = requests.get('http://localhost:5000/api/data_stats')
print(f"   状态码: {response.status_code}")
print(f"   数据统计: {response.json()}")

print("\n3. 测试POST上传端点是否存在:")
# 只是检查端点是否响应OPTIONS请求（CORS预检）
response = requests.options('http://localhost:5000/api/upload_training_data')
print(f"   OPTIONS状态码: {response.status_code}")
print(f"   Allow头: {response.headers.get('Allow', '无')}")