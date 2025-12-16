from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
import os
import threading
import json
from datetime import datetime
import uuid
from train_model import train_esp32_model

app = Flask(__name__)
CORS(app)  # 允许前端跨域访问

# 配置
UPLOAD_FOLDER = 'training_data'
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# 全局状态
training_status = {
    'is_training': False,
    'progress': 0,
    'current_step': '',
    'result': None
}

print("=" * 60)
print("✅ ESP32-S3 模型工厂后端启动成功!")
print("📡 可用端点:")
print("   训练状态: GET  http://localhost:5000/api/training_status")
print("   开始训练: POST http://localhost:5000/api/start_training")
print("   模型信息: GET  http://localhost:5000/api/model_info")
print("   下载模型: GET  http://localhost:5000/api/download_model/esp32_mobilenetv2_int8.tflite")
print("=" * 60)

@app.route('/')
def index():
    """首页 - 验证服务是否运行"""
    return jsonify({
        'service': 'ESP32模型工厂后端',
        'status': '运行中',
        'time': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
        'endpoints': {
            '上传数据': 'POST /api/upload_training_data',
            '查看统计': 'GET /api/data_stats'
        }
    })

# ⭐⭐⭐ 关键修复：确保这个路由正确定义 ⭐⭐⭐
@app.route('/api/upload_training_data', methods=['POST'])
def upload_training_data():
    """接收前端处理好的训练数据 - 支持POST方法"""
    try:
        print(f"\n📥 收到上传请求 - 时间: {datetime.now().strftime('%H:%M:%S')}")
        
        # 检查表单数据
        label = request.form.get('label')
        print(f"   标签: {label}")
        
        if not label:
            return jsonify({'error': '缺少标签参数'}), 400
        
        # 检查文件
        if 'processed_image' not in request.files:
            print("   ❌ 错误: 没有收到processed_image文件")
            return jsonify({'error': '没有上传图片文件'}), 400
            
        processed_file = request.files['processed_image']
        
        if processed_file.filename == '':
            return jsonify({'error': '文件名为空'}), 400
        
        print(f"   文件: {processed_file.filename}, 大小: {len(processed_file.read())}字节")
        processed_file.seek(0)  # 重置文件指针
        
        # 创建标签文件夹
        label_folder = os.path.join(UPLOAD_FOLDER, f'class_{label}')
        os.makedirs(label_folder, exist_ok=True)
        
        # 生成唯一文件名
        data_id = str(uuid.uuid4())[:8]
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        filename = f"{timestamp}_{data_id}.jpg"
        filepath = os.path.join(label_folder, filename)
        
        # 保存文件
        processed_file.save(filepath)
        file_size = os.path.getsize(filepath)
        
        print(f"   ✅ 保存成功: {filename} ({file_size}字节)")
        print(f"   路径: {filepath}")
        
        # 返回成功响应
        response = {
            'success': True,
            'id': data_id,
            'label': label,
            'filename': filename,
            'file_size': file_size,
            'message': f'Class {label} 图片已接收，可用于模型训练',
            'timestamp': timestamp
        }
        
        return jsonify(response)
        
    except Exception as e:
        print(f"   ❌ 服务器错误: {str(e)}")
        return jsonify({'error': f'服务器内部错误: {str(e)}'}), 500

@app.route('/api/data_stats', methods=['GET'])
def data_stats():
    """查看已收集的数据统计"""
    stats = {'class_A': 0, 'class_B': 0}
    
    if os.path.exists(UPLOAD_FOLDER):
        for label in ['A', 'B']:
            label_path = os.path.join(UPLOAD_FOLDER, f'class_{label}')
            if os.path.exists(label_path):
                count = len([f for f in os.listdir(label_path) if f.endswith('.jpg')])
                stats[f'class_{label}'] = count
    
    return jsonify(stats)

# 可选：提供文件下载
@app.route('/uploads/<label>/<filename>')
def get_uploaded_file(label, filename):
    """获取已上传的文件"""
    return send_from_directory(os.path.join(UPLOAD_FOLDER, f'class_{label}'), filename)


@app.route('/api/start_training', methods=['POST'])
def start_training():
    """开始模型训练"""
    global training_status

    if training_status['is_training']:
        return jsonify({
            'success': False,
            'message': '已有训练任务在进行中'
        })
    
    # 在后台线程中开始训练
    training_status = {
        'is_training': True,
        'progress': 0,
        'current_step': '准备训练数据...',
        'result': None,
        'start_time': datetime.now().isoformat()
    }
    
    def training_task():
        try:
            # 调用训练函数
            result = train_esp32_model(
                data_dir='training_data',
                output_dir='models'
            )
            
            training_status.update({
                'is_training': False,
                'progress': 100,
                'current_step': '训练完成',
                'result': result,
                'end_time': datetime.now().isoformat()
            })
            
        except Exception as e:
            training_status.update({
                'is_training': False,
                'progress': 0,
                'current_step': f'训练出错: {str(e)}',
                'result': {'success': False, 'error': str(e)},
                'end_time': datetime.now().isoformat()
            })
    
    # 启动训练线程
    thread = threading.Thread(target=training_task)
    thread.daemon = True
    thread.start()
    
    return jsonify({
        'success': True,
        'message': '训练任务已开始，请在后台查看进度',
        'task_id': str(uuid.uuid4())[:8]
    })

@app.route('/api/training_status', methods=['GET'])
def get_training_status():
    """获取训练状态"""
    return jsonify(training_status)

@app.route('/api/model_info', methods=['GET'])
def get_model_info():
    """获取已训练模型的信息"""
    model_path = 'models/esp32_mobilenetv2_int8.tflite'
    report_path = 'models/training_report.json'
    
    info = {
        'has_model': False,
        'model_size_kb': 0,
        'last_modified': None
    }
    
    if os.path.exists(model_path):
        info.update({
            'has_model': True,
            'model_size_kb': round(os.path.getsize(model_path) / 1024, 2),
            'last_modified': datetime.fromtimestamp(os.path.getmtime(model_path)).isoformat()
        })
    
    if os.path.exists(report_path):
        try:
            with open(report_path, 'r') as f:
                report = json.load(f)
                info['training_report'] = report
        except:
            pass
    
    return jsonify(info)

@app.route('/api/download_model/<filename>', methods=['GET'])
def download_model(filename):
    """下载训练好的模型"""
    models_dir = 'models'
    
    # 安全验证：只允许下载特定文件
    allowed_files = [
        'esp32_mobilenetv2_int8.tflite',
        'training_report.json',
        'esp32_mobilenetv2_int8_quant.json'  # 添加量化参数文件
    ]
    
    if filename not in allowed_files:
        return jsonify({'error': '文件不存在'}), 404
    
    filepath = os.path.join(models_dir, filename)
    
    if not os.path.exists(filepath):
        return jsonify({'error': '文件不存在'}), 404
    
    return send_from_directory(models_dir, filename, as_attachment=True)


if __name__ == '__main__':
    # 启动服务器，host='0.0.0.0'允许所有网络访问
    app.run(debug=True, host='0.0.0.0', port=5000)