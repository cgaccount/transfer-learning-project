// 配置 - 完全匹配你的优化策略
const TARGET_SIZE = 96; // ⚡ 核心：设为96×96以大幅降低计算量
let currentImageData = null;
let currentLabel = null;
let processedImageBuffer = null;

// DOM 元素
const uploadArea = document.getElementById('uploadArea');
const fileInput = document.getElementById('fileInput');
const originalPreview = document.getElementById('originalPreview');
const processedPreview = document.getElementById('processedPreview');
const originalDimensions = document.getElementById('originalDimensions');
const processingMsg = document.getElementById('processingMsg');
const submitBtn = document.getElementById('submitBtn');
const consoleDiv = document.getElementById('console');

// 初始化事件监听
uploadArea.addEventListener('click', () => fileInput.click());
uploadArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadArea.style.backgroundColor = '#f0f9ff';
});
uploadArea.addEventListener('dragleave', () => {
    uploadArea.style.backgroundColor = '';
});
uploadArea.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadArea.style.backgroundColor = '';
    if (e.dataTransfer.files.length) {
        handleImageUpload(e.dataTransfer.files[0]);
    }
});

fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
        handleImageUpload(e.target.files[0]);
    }
});

// 核心函数：处理图片上传
async function handleImageUpload(file) {
    if (!file.type.match('image.*')) {
        logToConsole('❌ 请上传图片文件 (JPG/PNG)');
        return;
    }

    consoleDiv.innerHTML = '';
    
    logToConsole(`📁 已接收文件: ${file.name} (${(file.size/1024).toFixed(1)}KB)`);
    
    // 显示处理状态
    processingMsg.style.display = 'block';
    
    try {
        // 1. 读取并预览原始图片
        const imgUrl = URL.createObjectURL(file);
        const img = new Image();
        
        await new Promise((resolve) => {
            img.onload = resolve;
            img.src = imgUrl;
        });
        
        // 显示原始图片和尺寸
        originalPreview.src = imgUrl;
        originalDimensions.textContent = `尺寸: ${img.width} × ${img.height}`;
        logToConsole(`📐 原始尺寸: ${img.width} × ${img.height}`);
        
        // 2. ⭐ 核心处理：调整分辨率并优化
        processedImageBuffer = await processImageForESP32(img);
        
        // 3. 在Canvas上显示处理后的图片
        const ctx = processedPreview.getContext('2d');
        ctx.clearRect(0, 0, TARGET_SIZE, TARGET_SIZE);
        
        // 创建临时Image显示处理结果
        const processedImg = new Image();
        processedImg.onload = () => {
            ctx.drawImage(processedImg, 0, 0, TARGET_SIZE, TARGET_SIZE);
            
            processingMsg.style.display = 'none';
            logToConsole(`✅ 处理完成！输出: ${TARGET_SIZE}×${TARGET_SIZE}, 数据大小: ${(processedImageBuffer.byteLength/1024).toFixed(2)}KB`);
            
            // 提示选择标签
            logToConsole('👉 请选择图片标签 (Class A 或 Class B)');
        };
        
        // 将ArrayBuffer转为Blob用于预览
        const blob = new Blob([processedImageBuffer], {type: 'image/jpeg'});
        processedImg.src = URL.createObjectURL(blob);
        
        currentImageData = {
            original: file,
            processedBuffer: processedImageBuffer,
            timestamp: new Date().toISOString()
        };
        
    } catch (error) {
        logToConsole(`❌ 处理失败: ${error.message}`);
        processingMsg.style.display = 'none';
    }
}

// ⚡ 核心图像处理函数
async function processImageForESP32(img) {
    // 创建离屏Canvas进行处理
    const canvas = document.createElement('canvas');
    canvas.width = TARGET_SIZE;
    canvas.height = TARGET_SIZE;
    const ctx = canvas.getContext('2d');
    
    // 关键步骤1：智能裁剪（保持主体）
    const { sx, sy, sw, sh } = calculateCropRegion(img);
    
    // 关键步骤2：高质量缩放
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, TARGET_SIZE, TARGET_SIZE);
    
    // 关键步骤4：转换为 JPEG（压缩率高，适合传输）
    return new Promise((resolve) => {
        canvas.toBlob(
            (blob) => {
                blob.arrayBuffer().then(resolve);
            },
            'image/jpeg',
            1 // 质量参数：平衡质量和大小
        );
    });
}

// 计算裁剪区域（保持图片主体）
function calculateCropRegion(img) {
    const aspectOriginal = img.width / img.height;
    const aspectTarget = 1; // 1:1 正方形
    
    let sx, sy, sw, sh;
    
    if (aspectOriginal > aspectTarget) {
        // 原图更宽，裁剪左右
        sh = img.height;
        sw = sh * aspectTarget;
        sx = (img.width - sw) / 2;
        sy = 0;
    } else {
        // 原图更高，裁剪上下
        sw = img.width;
        sh = sw / aspectTarget;
        sx = 0;
        sy = (img.height - sh) / 2;
    }
    
    logToConsole(`✂️ 智能裁剪区域: [${sx.toFixed(0)}, ${sy.toFixed(0)}, ${sw.toFixed(0)}, ${sh.toFixed(0)}]`);
    return { sx, sy, sw, sh };
}

// 标签选择
function selectLabel(label) {
    currentLabel = label;
    document.getElementById('selectedLabel').textContent = `当前选择: Class ${label}`;
    document.getElementById('selectedLabel').style.color = label === 'A' ? '#4CAF50' : '#2196F3';
    
    // 启用提交按钮
    submitBtn.disabled = !(currentImageData && currentLabel);
    submitBtn.textContent = `🚀 提交 Class ${label} 图片到训练管道`;
    
    logToConsole(`🏷️ 标签已选择: Class ${label}`);
}

// 提交数据到后端
submitBtn.addEventListener('click', async () => {
    if (!currentImageData || !currentLabel) return;
    
    submitBtn.disabled = true;
    submitBtn.innerHTML = '⏳ 提交中...';
    
    // 准备FormData
    const formData = new FormData();
    formData.append('label', currentLabel);
    formData.append('timestamp', currentImageData.timestamp);
    
    // 添加原始图片（可选，用于备份）
    formData.append('original_image', currentImageData.original);
    
    // 添加处理后的图片（核心训练数据）
    const processedBlob = new Blob(
        [currentImageData.processedBuffer], 
        { type: 'image/jpeg' }
    );
    formData.append('processed_image', processedBlob, 'esp32_ready.jpg');
    
    // 添加处理元数据
    formData.append('target_size', TARGET_SIZE);
    formData.append('format', 'jpeg');
    
    try {
        logToConsole('📤 正在提交数据到训练服务器...');
        
        // ⭐ 这里是你的后端API端点
        const response = await fetch('http://localhost:5000/api/upload_training_data', {
            method: 'POST',
            body: formData
        });
        
        const result = await response.json();
        
        if (response.ok) {
            logToConsole(`✅ 提交成功！ID: ${result.id}`);
            logToConsole(`   后端接收: ${result.message}`);
            
            // 重置界面
            setTimeout(() => {
                submitBtn.innerHTML = '✅ 已提交！上传下一张';
                submitBtn.disabled = false;
                currentLabel = null;
                document.getElementById('selectedLabel').textContent = '';
            }, 2000);
        } else {
            throw new Error(result.error || '提交失败');
        }
        
    } catch (error) {
        logToConsole(`❌ 提交错误: ${error.message}`);
        submitBtn.disabled = false;
        submitBtn.innerHTML = '⚠️ 重试提交';
    }
});

// 工具函数：输出到控制台
function logToConsole(message) {
    const timestamp = new Date().toLocaleTimeString();
    consoleDiv.innerHTML = `[${timestamp}] ${message}\n` + consoleDiv.innerHTML;
}

function startTraining() {
    // 1. 禁用按钮并显示加载状态
    const btn = document.getElementById('startTrainingBtn');
    btn.disabled = true;
    btn.innerHTML = '⏳ 训练中...';

    // 2. 初始化UI状态
    const statusText = document.getElementById('trainingStatus');
    const stepText = document.getElementById('trainingStep');
    const progressBar = document.getElementById('progressBar');
    statusText.textContent = '正在启动MobileNetV2迁移学习...';
    stepText.textContent = '连接到训练服务器...';
    progressBar.style.width = '10%';

    // 3. 发送训练请求到后端
    fetch('http://localhost:5000/api/start_training', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            // 4. 启动成功，开始轮询状态
            statusText.textContent = '训练任务已开始，正在后台运行...';
            progressBar.style.width = '20%';
            pollTrainingStatus(); // 关键：轮询训练状态
        } else {
            // 5. 启动失败，恢复按钮
            statusText.textContent = '训练启动失败';
            stepText.textContent = data.message || '未知错误';
            btn.disabled = false;
            btn.innerHTML = '🚀 重试训练';
        }
    })
    .catch(error => {
        // 6. 网络错误处理
        statusText.textContent = '网络错误';
        stepText.textContent = error.message;
        btn.disabled = false;
        btn.innerHTML = '🚀 重试训练';
    });
}

function pollTrainingStatus() {
    const interval = setInterval(() => {
        fetch('http://localhost:5000/api/training_status')
            .then(response => response.json())
            .then(status => {
                const statusText = document.getElementById('trainingStatus');
                const stepText = document.getElementById('trainingStep');
                const progressBar = document.getElementById('progressBar');
                const btn = document.getElementById('startTrainingBtn');

                // 1. 更新训练状态和步骤
                statusText.textContent = status.is_training ? '训练进行中...' : '训练已完成';
                stepText.textContent = status.current_step;

                // 2. 更新进度条（模拟进度）
                if (status.is_training) {
                    progressBar.style.width = Math.min(status.progress + 30, 90) + '%';
                } else {
                    // 3. 训练完成
                    progressBar.style.width = '100%';
                    clearInterval(interval); // 停止轮询

                    if (status.result?.success) {
                        // 4. 训练成功
                        statusText.textContent = '✅ 训练成功完成！';
                        // stepText.textContent = `模型大小: ${status.result.model_size_kb.toFixed(1)} KB`;
                        // document.getElementById('downloadModelBtn').disabled = false; // 启用下载按钮
                        // fetchModelInfo(); // 获取模型详情
                        btn.disabled = false;
                        btn.innerHTML = '🔄 重新训练';
                    } else {
                        // 5. 训练失败
                        statusText.textContent = '❌ 训练失败';
                        stepText.textContent = status.result?.message || '未知错误';
                        btn.disabled = false;
                        btn.innerHTML = '🚀 重试训练';
                    }
                }
            });
    }, 2000); // 每2秒轮询一次
}

// 页面初始化日志
logToConsole('🎯 ESP32-S3 模型数据采集器已启动');
logToConsole(`🎯 目标分辨率: ${TARGET_SIZE}×${TARGET_SIZE} (为毫秒级推理优化)`);


// ============================================
// 维度C：TFLite模型验证功能（修正版）
// 严格按照训练预处理：96×96 RGB → Normalize → INT8
// ============================================

// 验证区全局变量
let tfliteModel = null;
let testImageTensor = null;

// 新增函数：解析量化参数
function getQuantizationParams(interpreter) {
    const inputTensor = interpreter.getInputTensor(0);
    const outputTensor = interpreter.getOutputTensor(0);
    
    return {
        input_scale: inputTensor().quantizationParams.scale,
        input_zeroPoint: inputTensor().quantizationParams.zeroPoint,
        output_scale: outputTensor().quantizationParams.scale,
        output_zeroPoint: outputTensor().quantizationParams.zeroPoint
    };
}

// 全局变量存储模型和量化参数
let inputQuantizationParams = null;
let outputQuantizationParams = null;

// 加载TFLite模型
async function loadTFLiteModel() {
    const loadBtn = document.getElementById('loadModelBtn');
    const modelStatus = document.getElementById('modelStatus');
    
    loadBtn.disabled = true;
    loadBtn.innerHTML = '⏳ 加载中...';
    modelStatus.textContent = '正在加载INT8 TFLite模型...';
    
    try {
        logToConsole('🔍 开始加载INT8 TFLite模型...');
        
        // 检查后端是否有模型文件
        const modelResponse = await fetch('http://localhost:5000/api/model_info');
        const modelInfo = await modelResponse.json();
        
        if (!modelInfo.has_model) {
            throw new Error('后端没有找到训练好的模型，请先训练模型！');
        }
        
        logToConsole(`📦 找到模型: ${modelInfo.model_size_kb}KB`);
        
        // 加载TFLite模型（从后端下载）
        const modelUrl = 'http://localhost:5000/api/download_model/esp32_mobilenetv2_int8.tflite';
        const quantParamsUrl='http://localhost:5000/api/download_model/esp32_mobilenetv2_int8_quant.json'
        
        // ⚠️ 注意：需要确认tfjs-tflite库是否正确加载
        if (typeof tflite === 'undefined') {
            throw new Error('TensorFlow.js TFLite库未加载，请检查CDN链接！');
        }
        
        // 1. 加载量化参数JSON
        const quantResponse = await fetch(quantParamsUrl);
        const quantParams = await quantResponse.json();
        
        inputQuantizationParams = {
            scale: quantParams.input_scale,
            zero_point: quantParams.input_zero_point  // 小写 + 下划线
        };
        
        outputQuantizationParams = {
            scale: quantParams.output_scale,
            zero_point: quantParams.output_zero_point // 小写 + 下划线
        };
            
        // 打印确认已正确加载
        console.log("✅ 量化参数加载成功:");
        console.log("   输入量化: scale =", inputQuantizationParams.scale, 
                  ", zero_point =", inputQuantizationParams.zero_point); // 修正字段名
        console.log("   输出量化: scale =", outputQuantizationParams.scale, 
                  ", zero_point =", outputQuantizationParams.zero_point); // 修正字段名
        
        // 2. 加载TFLite模型
        tfliteModel = await tflite.loadTFLiteModel(modelUrl);
        
        const inputInfo = tfliteModel.inputs[0];
        console.log("✅ 模型加载成功, 输入信息:");
        console.log("   Shape:", inputInfo.shape);
        return true;
    } catch (error) {
        modelStatus.textContent = '❌ 模型加载失败';
        modelStatus.style.color = '#ff5e62';
        loadBtn.disabled = false;
        loadBtn.innerHTML = '🔄 重新加载模型';
        logToConsole(`❌ 模型加载失败: ${error.message}`);
        alert(`模型加载失败: ${error.message}\n请确保已完成训练并生成了INT8模型。`);
    }
}

// 处理测试图片上传 - 直接预处理，不显示
function handleTestImageUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    
    logToConsole(`📄 加载测试图片: ${file.name}`);
    
    const reader = new FileReader();
    reader.onload = function(e) {
        const img = new Image();
        img.onload = function() {
            try {
                // ⭐ 关键：进行与训练完全一致的预处理
                testImageTensor = preprocessImageForInference(img);
                
                logToConsole(`✅ 测试图片预处理完成`);
                logToConsole(`   - 原始尺寸: ${img.width}×${img.height}`);
                logToConsole(`   - 处理后: 96×96 RGB → Normalized`);
                
                // 启用推理按钮
                if (tfliteModel) {
                    document.getElementById('runInferenceBtn').disabled = false;
                }
                
            } catch (error) {
                logToConsole(`❌ 图片预处理失败: ${error.message}`);
                alert(`图片预处理失败: ${error.message}`);
            }
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}



//  // 修改验证区图片预处理函数
// function preprocessImageForInference(img) {
//     // 1. 首次智能裁剪和缩放（96x96）- 模拟训练数据的原始处理
//     const firstPassCanvas = document.createElement('canvas');
//     firstPassCanvas.width = 96;
//     firstPassCanvas.height = 96;
//     const firstPassCtx = firstPassCanvas.getContext('2d');
//     const { sx, sy, sw, sh } = calculateCropRegion(img);
//     firstPassCtx.drawImage(img, sx, sy, sw, sh, 0, 0, 96, 96);
    
//     // 2. JPEG 压缩与解压缩 (85%质量)- 精确匹配训练数据处理
//     const compressedImg = compressAndDecompressImage(firstPassCanvas);
    
//     // 3. 最终处理-准备模型输入
//     const finalCanvas = document.createElement('canvas');
//     finalCanvas.width = 96;
//     finalCanvas.height = 96;
//     const finalCtx = finalCanvas.getContext('2d');
//     finalCtx.drawImage(compressedImg, 0, 0, 96, 96);
    
//     // 4. 获取最终图像数据
//     const imageData = finalCtx.getImageData(0, 0, 96, 96);

//     const scale = inputQuantizationParams.scale;
//     const zero_point = inputQuantizationParams.zero_point;
    
//     const inputTensor = new Int8Array(96 * 96 * 3); 
    
//     let offset = 0;
//     for (let i = 0; i < imageData.data.length; i += 4) {
//         const r = imageData.data[i];
//         const g = imageData.data[i + 1];
//         const b = imageData.data[i + 2];
        
//         // MobileNetV2预处理（必须完全相同）
//         const rNormalized = (r / 127.5) - 1;
//         const gNormalized = (g / 127.5) - 1;
//         const bNormalized = (b / 127.5) - 1;
        
//         // 量化为INT8
//         const rQuantized = Math.round(rNormalized / scale) + zero_point;
//         const gQuantized = Math.round(gNormalized / scale) + zero_point;
//         const bQuantized = Math.round(bNormalized / scale) + zero_point;
        
//         // 边界检查
//         inputTensor[offset] = Math.max(-128, Math.min(127, rQuantized));
//         inputTensor[offset + 1] = Math.max(-128, Math.min(127, gQuantized));
//         inputTensor[offset + 2] = Math.max(-128, Math.min(127, bQuantized));
//         offset += 3;
//     }
    
//     return tf.tensor(
//         Array.from(inputTensor),
//         [1, 96, 96, 3],
//         'int32'
//     );
// }

// function compressAndDecompressImage(originalImg) {
//     return new Promise((resolve, reject) => {
//         // 1. 创建第一阶段Canvas（用于压缩）
//         const canvas1 = document.createElement('canvas');
//         canvas1.width = 96;
//         canvas1.height = 96;
//         const ctx = canvas1.getContext('2d');
        
//         // 2. 计算裁剪区域并绘制原始图像到canvas1
//         const cropRegion = calculateCropRegion(originalImg);
//         ctx.drawImage(
//             originalImg, 
//             cropRegion.sx, cropRegion.sy, cropRegion.sw, cropRegion.sh,
//             0, 0, 96, 96
//         );
        
//         // 3. 压缩为JPEG（高质量85%）
//         canvas1.toBlob((blob) => {
//             if (!blob) {
//                 reject(new Error("JPEG压缩失败: 无法生成blob"));
//                 return;
//             }
            
//             // 4. 创建新图像（解压缩）
//             const decompressedImg = new Image();
//             decompressedImg.onload = () => {
//                 // 使用完立即释放URL以节省内存
//                 URL.revokeObjectURL(decompressedImg.src);
//                 resolve(decompressedImg);
//             };
//             decompressedImg.onerror = (e) => {
//                 reject(new Error(`JPEG解压缩失败: ${e.message}`));
//             };
            
//             // 创建临时URL并加载
//             decompressedImg.src = URL.createObjectURL(blob);
            
//         }, 'image/jpeg', 0.85);
//     });
// }


function preprocessImageForInference(img) {
    // 1. 创建离屏Canvas进行resize到96×96
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    
    // 2. 智能裁剪（与训练时完全相同的逻辑）
    const { sx, sy, sw, sh } = calculateCropRegion(img);
    
    // 3. 绘制并resize到96×96
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 96, 96);
    
    // 4. 获取图像数据（RGB格式）
    const imageData = ctx.getImageData(0, 0, 96, 96);

    const scale = inputQuantizationParams.scale;
    const zero_point = inputQuantizationParams.zero_point; // 使用下划线命名
    // 创建输入张量数组
    const inputTensor = new Int8Array(96 * 96 * 3); 
    
    let offset = 0;
    for (let i = 0; i < imageData.data.length; i += 4) {
        const r = imageData.data[i];
        const g = imageData.data[i + 1];
        const b = imageData.data[i + 2];
        
        // 修改2：使用正确的量化公式
        // 公式：int8_value = (normalized_value / scale) + zero_point
        const rQuantized = Math.round((r / 127.5 - 1) / scale + zero_point);
        const gQuantized = Math.round((g / 127.5 - 1) / scale + zero_point);
        const bQuantized = Math.round((b / 127.5 - 1) / scale + zero_point);
        // const rQuantized = Math.round((r / 127.5 - 1) );
        // const gQuantized = Math.round((g / 127.5 - 1) );
        // const bQuantized = Math.round((b / 127.5 - 1) );
        
        // 修改3：添加边界检查确保在int8范围内
        inputTensor[offset] = Math.max(-128, Math.min(127, rQuantized));
        inputTensor[offset + 1] = Math.max(-128, Math.min(127, gQuantized));
        inputTensor[offset + 2] = Math.max(-128, Math.min(127, bQuantized));
        offset += 3;
    }
    
    // 修改4：使用正确的数据类型 (int8) 并转换为普通数组
    return tf.tensor(
        Array.from(inputTensor), // 转换为普通JS数组
        [1, 96, 96, 3],
        'int32');
    }

// 运行推理
async function runInference() {
    if (!tfliteModel) {
        alert('请先加载模型！');
        return;
    }
    
    if (!testImageTensor) {
        alert('请先上传测试图片！');
        return;
    }
    
    const runBtn = document.getElementById('runInferenceBtn');
    const resultDiv = document.getElementById('inferenceResult');
    const timerDiv = document.getElementById('inferenceTimer');
    
    runBtn.disabled = true;
    runBtn.innerHTML = '⏳ 推理中...';
    resultDiv.style.display = 'block';
    timerDiv.style.display = 'block';
    
    // 清空之前的结果
    document.getElementById('resultDetails').textContent = '正在推理...';
    document.getElementById('esp32Check').style.display = 'none';
    
    try {
        logToConsole('🤖 开始推理...');
        
        // 记录开始时间
        const startTime = performance.now();
        
        const outputTensor = tfliteModel.predict(testImageTensor);

        const inferenceTime = performance.now() - startTime;
        console.log(`⏱️ 推理完成。执行时间: ${inferenceTime.toFixed(1)}ms`);
        
        // 处理输出 - 反量化
        console.log("📊 处理模型输出...");
        // 反量化处理（输出部分）
        const int8Output = outputTensor.dataSync();
        const probabilities = [];
        
        console.log("模型输出",int8Output[0]);

        for (let i = 0; i < int8Output.length; i++) {
            // 改为正确公式：(int_value + zero_point) * scale
            const dequantized = (int8Output[i] - outputQuantizationParams.zero_point) * outputQuantizationParams.scale;
            probabilities.push(dequantized);
        }
        
        // probabilities.push(int8Output[0]);

        let confidence_class1 = probabilities[0];            
        let confidence_class0 = 1 - probabilities[0]; 

        

        const confidenceA = (confidence_class0 * 100).toFixed(2);
        const confidenceB = (confidence_class1 * 100).toFixed(2);
        
        document.getElementById('confidenceA').textContent = `${confidenceA}%`;
        document.getElementById('confidenceB').textContent = `${confidenceB}%`;
        
        // 更新置信度条
        document.getElementById('confidenceBarA').style.width = `${confidenceA}%`;
        document.getElementById('confidenceBarB').style.width = `${confidenceB}%`;

        classNames=['A','B'];
        confidences=[confidence_class0,confidence_class1];
        
        // 确定预测结果
        const predictedClass = confidence_class0 > confidence_class1 ? 0 : 1;
        const predictedClassName = classNames[predictedClass];
        const predictedConfidence = (confidences[predictedClass] * 100).toFixed(2);

        const predictionText = document.getElementById('predictionText');
        const predictionConfidence = document.getElementById('predictionConfidence');
        
        predictionText.textContent = `预测结果: ${predictedClassName}`;
        predictionText.style.color = predictedClass === 0 ? '#4CAF50' : '#2196F3';
        
        predictionConfidence.textContent = `置信度: ${predictedConfidence}% | 推理耗时: ${inferenceTime}ms`;
        
        // 更新详细数据
        const resultDetails = document.getElementById('resultDetails');
        const resultData = {
            timestamp: new Date().toISOString(),
            inference_time_ms: parseFloat(inferenceTime),
            preprocessing: {
                resize: '96×96',
                color_space: 'RGB',
                normalization: '/127.5 - 1',
                input_range: '[-1, 1]',
                input_dtype: 'float32'
            },
            predictions: [
                { class: 'Class A', confidence: parseFloat(confidenceA) },
                { class: 'Class B', confidence: parseFloat(confidenceB) }
            ],
            predicted_class: predictedClassName,
            predicted_confidence: parseFloat(predictedConfidence),
            input_shape: [1, 96, 96, 3],
            model_format: 'INT8 TFLite'
        };
        
        resultDetails.textContent = JSON.stringify(resultData, null, 2);
        
        // 检查ESP32-S3兼容性
        checkESP32Performance(inferenceTime);
    } catch (error) {
        console.error("❌ 预测失败:", error);
    } finally {
        runBtn.disabled = false;
        runBtn.innerHTML = '🤖 再次推理';
    }
}

// 验证预处理是否正确
function validatePreprocessing(tensor) {
    // 获取张量数据
    const data = tensor.dataSync();
    
    // 检查数据范围：应该在[-1, 1]之间
    let minVal = Infinity;
    let maxVal = -Infinity;
    
    for (let i = 0; i < Math.min(100, data.length); i++) {
        minVal = Math.min(minVal, data[i]);
        maxVal = Math.max(maxVal, data[i]);
    }
    
    logToConsole(`🔍 预处理验证:`);
    logToConsole(`   - 数据范围: [${minVal.toFixed(3)}, ${maxVal.toFixed(3)}]`);
    logToConsole(`   - 期望范围: [-1.0, 1.0]`);
    
    // 检查是否在合理范围内
    if (minVal >= -1.1 && maxVal <= 1.1) {
        logToConsole(`   ✅ 预处理正确！`);
    } else {
        logToConsole(`   ⚠️  预处理可能有问题！`);
    }
}

// 更新推理结果显示
function updateInferenceResults(confidences, classNames, inferenceTime) {
    // 更新置信度百分比
    const confidenceA = (confidences[0] * 100).toFixed(2);
    const confidenceB = (confidences[1] * 100).toFixed(2);
    
    document.getElementById('confidenceA').textContent = `${confidenceA}%`;
    document.getElementById('confidenceB').textContent = `${confidenceB}%`;
    
    // 更新置信度条
    document.getElementById('confidenceBarA').style.width = `${confidenceA}%`;
    document.getElementById('confidenceBarB').style.width = `${confidenceB}%`;
    
    // 确定预测结果
    const predictedClass = confidences[0] > confidences[1] ? 0 : 1;
    const predictedClassName = classNames[predictedClass];
    const predictedConfidence = (confidences[predictedClass] * 100).toFixed(2);
    
    // 更新最终预测显示
    const predictionText = document.getElementById('predictionText');
    const predictionConfidence = document.getElementById('predictionConfidence');
    
    predictionText.textContent = `预测结果: ${predictedClassName}`;
    predictionText.style.color = predictedClass === 0 ? '#4CAF50' : '#2196F3';
    
    predictionConfidence.textContent = `置信度: ${predictedConfidence}% | 推理耗时: ${inferenceTime}ms`;
    
    // 更新详细数据
    const resultDetails = document.getElementById('resultDetails');
    const resultData = {
        timestamp: new Date().toISOString(),
        inference_time_ms: parseFloat(inferenceTime),
        preprocessing: {
            resize: '96×96',
            color_space: 'RGB',
            normalization: '/127.5 - 1',
            input_range: '[-1, 1]',
            input_dtype: 'float32'
        },
        predictions: [
            { class: 'Class A', confidence: parseFloat(confidenceA) },
            { class: 'Class B', confidence: parseFloat(confidenceB) }
        ],
        predicted_class: predictedClassName,
        predicted_confidence: parseFloat(predictedConfidence),
        input_shape: [1, 96, 96, 3],
        model_format: 'INT8 TFLite'
    };
    
    resultDetails.textContent = JSON.stringify(resultData, null, 2);
    
    // 检查ESP32-S3兼容性
    checkESP32Performance(inferenceTime);
}

// 检查ESP32-S3性能估算
function checkESP32Performance(actualWebTime) {
    const esp32Check = document.getElementById('esp32Check');
    const compatibilityDetails = document.getElementById('compatibilityDetails');
    
    // ESP32-S3性能估算因子（Web端通常比ESP32快3-10倍）
    // 这里取保守估计：5倍
    const esp32SpeedFactor = 5;
    const estimatedESP32Time = (actualWebTime * esp32SpeedFactor).toFixed(0);
    
    const isCompatible = estimatedESP32Time < 200; // 目标<200ms
    
    esp32Check.style.display = 'block';
    esp32Check.style.borderLeftColor = isCompatible ? '#4CAF50' : '#ff5e62';
    
    compatibilityDetails.innerHTML = 
        `📊 ESP32-S3性能估算:<br>` +
        `   - Web端推理耗时: ${actualWebTime}ms<br>` +
        `   - 估算ESP32-S3耗时: ~${estimatedESP32Time}ms (×${esp32SpeedFactor})<br>` +
        `   - 目标要求: <200ms<br>` +
        `   ${isCompatible ? '✅ 满足毫秒级响应目标！' : '⚠️ 可能无法满足200ms目标'}`;
    
    if (isCompatible) {
        logToConsole(`🎯 成功！估算ESP32推理时间 ${estimatedESP32Time}ms < 200ms目标`);
    } else {
        logToConsole(`📉 警告：估算ESP32推理时间 ${estimatedESP32Time}ms > 200ms目标`);
    }
}