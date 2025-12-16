import os
import numpy as np
import tensorflow as tf
from tensorflow import keras
from tensorflow.keras import layers, models
from tensorflow.keras.applications import MobileNetV2
from tensorflow.keras.preprocessing.image import ImageDataGenerator
import cv2
from datetime import datetime
import json
from sklearn.model_selection import train_test_split
from tflite_support import metadata as _metadata

class MobileNetV2Trainer:
    def __init__(self, input_shape=(96, 96, 3), num_classes=2):

        self.input_shape = input_shape
        self.num_classes = num_classes
        self.model = None
        self.history = None

        tf.config.optimizer.set_jit(True)  # 启用XLA编译优化
        
    def build_model(self, alpha=1):
         #alpha: 网络宽度乘子

        base_model = MobileNetV2(
            input_shape=self.input_shape,
            alpha=alpha,
            include_top=False,
            weights='imagenet', 
            pooling='avg'
        )
        
        base_model.trainable = False

        inputs = keras.Input(shape=self.input_shape)
        #(-1,1)
        # x = keras.applications.mobilenet_v2.preprocess_input(inputs)

        x = base_model(inputs,training=False)
        x = layers.Dropout(0.2)(x)
        x=layers.Dense(128, activation='relu')(x)
        # x=layers.Dense(128, activation='relu')(x)
        
        outputs = layers.Dense(1, activation='sigmoid')(x)

        self.model = models.Model(inputs=inputs, outputs=outputs, name="esp32_mobilenetv2")

        # if self.num_classes == 2:
        #     loss = 'binary_crossentropy'
        # else:
        #     loss = 'sparse_categorical_crossentropy'
        self.model.compile(
            optimizer=keras.optimizers.Adam(learning_rate=0.001),
            loss='binary_crossentropy',
            metrics=['accuracy']
        )
        
        self.model.summary()
        return self.model
    
    def load_training_data(self, data_dir='training_data'):
        
        images = []
        labels = []
        class_names = ['A', 'B']
        
        for class_idx, class_name in enumerate(class_names):
            class_dir = os.path.join(data_dir, f'class_{class_name}')
            
            if not os.path.exists(class_dir):
                print(f" 目录不存在 {class_dir}")
                continue

            for filename in os.listdir(class_dir):
                if filename.endswith(('.jpg', '.jpeg')):
                    img_path = os.path.join(class_dir, filename)
                    img = cv2.imread(img_path)
                    if img is None:
                        continue
                    img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)

                    if img.shape[:2] != self.input_shape[:2]:
                        img = cv2.resize(img, (self.input_shape[1], self.input_shape[0]))

                    
                    images.append(img)
                    labels.append(class_idx)
            
        
        if not images:
            raise ValueError("没有找到训练数据！请先上传图片到前端。")
        
        images = np.array(images, dtype=np.float32)
        labels = np.array(labels, dtype=np.int32)


        train_images, val_images, train_labels, val_labels = train_test_split(
        images, labels, 
        test_size=0.2,          
        random_state=42,        
        shuffle=True,          
        stratify=labels    
    )
        
        return (train_images, train_labels), (val_images, val_labels)
    
    def train(self, train_data, val_data, epochs=20, batch_size=8):
        train_images, train_labels = train_data
        val_images, val_labels = val_data


        datagen = ImageDataGenerator(
        # color_mode='rgb',
        rotation_range=10,
        width_shift_range=0.1,
        height_shift_range=0.1,
        zoom_range=0.1,
        horizontal_flip=True,
        fill_mode='nearest'
    )
    
        def mobile_net_generator(images, labels, batch_size):
            
            gen = datagen.flow(images, labels, batch_size=batch_size, shuffle=True)
            
            while True:
                batch_images, batch_labels = next(gen)

                batch_images_preprocessed = keras.applications.mobilenet_v2.preprocess_input(batch_images)
                
                yield batch_images_preprocessed, batch_labels

        self.history = self.model.fit(
            mobile_net_generator(train_images.copy(), train_labels, batch_size),
            steps_per_epoch=len(train_images) // batch_size,
            epochs=epochs,
            validation_data=(keras.applications.mobilenet_v2.preprocess_input(val_images), val_labels),
            callbacks=
            [
                keras.callbacks.EarlyStopping(
                    monitor='val_loss',
                    patience=5,
                    restore_best_weights=True),
                keras.callbacks.ReduceLROnPlateau(
                    monitor='val_loss',
                    factor=0.5,
                    patience=3)
            ],
            verbose=1
        )
        
        val_loss, val_acc = self.model.evaluate(val_images, val_labels, verbose=0)
        print(f"训练完成！验证准确率: {val_acc:.2%}, 验证损失: {val_loss:.4f}")
        
        return self.history

    
    
    def convert_to_tflite_int8(self, train_data,output_path='models/esp32_model_int8.tflite'):
        
        train_images,_=train_data
        train_images=keras.applications.mobilenet_v2.preprocess_input(train_images)
        os.makedirs(os.path.dirname(output_path), exist_ok=True)

        converter = tf.lite.TFLiteConverter.from_keras_model(self.model)
        converter.optimizations = [tf.lite.Optimize.DEFAULT]

        def representative_dataset():
            for input_value in tf.data.Dataset.from_tensor_slices(train_images).batch(1).take(min(100,len(train_images))):
                
                yield [input_value]
        
        converter.representative_dataset = representative_dataset
        converter.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS_INT8]
        converter.inference_input_type = tf.int8
        converter.inference_output_type = tf.int8

        tflite_model = converter.convert()

        with open(output_path, 'wb') as f:
            f.write(tflite_model)

        # 保存模型后获取量化参数并保存到 JSON
        interpreter = tf.lite.Interpreter(model_path=output_path)
        interpreter.allocate_tensors()
        input_details = interpreter.get_input_details()[0]
        output_details = interpreter.get_output_details()[0]
        
        # 提取量化参数
        quant_params = {
            'input_scale': float(input_details['quantization_parameters']['scales'][0]),
            'input_zero_point': int(input_details['quantization_parameters']['zero_points'][0]),
            'output_scale': float(output_details['quantization_parameters']['scales'][0]),
            'output_zero_point': int(output_details['quantization_parameters']['zero_points'][0])
        }
        
        # 保存到量化参数文件
        quant_file = output_path.replace('.tflite', '_quant.json')
        with open(quant_file, 'w') as f:
            json.dump(quant_params, f)
        
        print(f"量化参数保存到: {quant_file}")
        
        # 6. 验证转换结果
        self._verify_tflite_model(output_path)
        
        return output_path
    
    def _verify_tflite_model(self, model_path):
        """验证TFLite模型是否成功转换为INT8"""
        print(f"🔍 验证TFLite模型: {model_path}")
        
        # 加载TFLite模型
        interpreter = tf.lite.Interpreter(model_path=model_path)
        interpreter.allocate_tensors()
        
        # 获取输入输出详情
        input_details = interpreter.get_input_details()
        output_details = interpreter.get_output_details()
        
        print(f"   ✅ 模型输入: {input_details[0]['shape']}, dtype: {input_details[0]['dtype']}")
        print(f"   ✅ 模型输出: {output_details[0]['shape']}, dtype: {output_details[0]['dtype']}")

        print("量化参数:", input_details[0]['quantization_parameters'])
        
        # 检查是否为INT8
        if input_details[0]['dtype'] == np.int8 and output_details[0]['dtype'] == np.int8:
            print("   🎉 INT8量化成功！模型已准备好部署到ESP32-S3")
        else:
            print("   ⚠️  警告: 模型不是INT8格式，ESP32-S3上可能运行缓慢")
    
    def save_training_report(self, report_path='models/training_report.json'):
        """保存训练报告"""
        if self.history is None:
            return
        
        report = {
            'timestamp': datetime.now().isoformat(),
            'input_shape': self.input_shape,
            'model_type': 'MobileNetV2',
            'final_accuracy': float(self.history.history['val_accuracy'][-1]),
            'final_loss': float(self.history.history['val_loss'][-1]),
            'training_history': {
                'accuracy': [float(x) for x in self.history.history['accuracy']],
                'val_accuracy': [float(x) for x in self.history.history['val_accuracy']],
                'loss': [float(x) for x in self.history.history['loss']],
                'val_loss': [float(x) for x in self.history.history['val_loss']]
            },
            'esp32_optimized': True,
            'quantization': 'INT8'
        }
        
        os.makedirs(os.path.dirname(report_path), exist_ok=True)
        with open(report_path, 'w') as f:
            json.dump(report, f, indent=2)
        
        print(f"训练报告已保存到: {report_path}")


def train_esp32_model(data_dir='training_data', output_dir='models'):
    
    try:
        trainer = MobileNetV2Trainer(input_shape=(96, 96, 3), num_classes=2)
        trainer.build_model(alpha=1)

        train_data, val_data = trainer.load_training_data(data_dir)
        

        trainer.train(train_data, val_data, epochs=20, batch_size=8)
        

        model_path = trainer.convert_to_tflite_int8(
            train_data,os.path.join(output_dir, 'esp32_mobilenetv2_int8.tflite')
        )
        
        trainer.save_training_report(
            os.path.join(output_dir, 'training_report.json')
        )
        
        # 生成量化参数JSON路径
        quant_path = model_path.replace('.tflite', '_quant.json')
        
        print("=" * 60)
        print("训练完成！模型已准备好部署到ESP32-S3")
        print(f"TFLite模型: {model_path}")
        print(f"模型大小: {os.path.getsize(model_path) / 1024:.1f} KB")
        print(f"量化参数: {quant_path}")
        print("=" * 60)
        
        return {
            'success': True,
            'model_path': model_path,
            'model_size_kb': os.path.getsize(model_path) / 1024,
            'quantization_params': quant_path,
            'message': 'MobileNetV2模型训练完成并已转换为INT8 TFLite格式'
        }
        
    except Exception as e:
        print(f"训练失败: {str(e)}")
        return {
            'success': False,
            'error': str(e),
            'message': '模型训练失败，请检查数据'
        }

if __name__ == '__main__':
    result = train_esp32_model()
    print(f"结果: {result}")