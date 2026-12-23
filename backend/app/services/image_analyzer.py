import logging
import urllib.request
from io import BytesIO
import imagehash
from PIL import Image

logger = logging.getLogger(__name__)

class ImageAnalyzer:
    """
    Yorumlardaki fotoğrafların hash değerlerini çıkarıp, 
    kopya görsel (farklı hesaplardan yüklenen aynı görsel) tespitini yapar.
    ImageHash (pHash) kullanılarak kırpılmış, çözünürlüğü değişmiş veya filtrelenmiş 
    aynı görselleri de tespit eder.
    """
    def __init__(self):
        self.hashes = {} # {hash_string: [image_url1, image_url2]}
        
    def download_image(self, url: str) -> Image.Image:
        try:
            req = urllib.request.Request(
                url, 
                headers={'User-Agent': 'Mozilla/5.0'}
            )
            with urllib.request.urlopen(req, timeout=5) as response:
                img_data = response.read()
                return Image.open(BytesIO(img_data))
        except Exception as e:
            logger.warning(f"Resim indirilemedi veya işlenemedi ({url}): {e}")
            return None

    def analyze_images(self, reviews_with_images: list) -> list:
        suspicious_list = []
        self.hashes = {}
        
        for review in reviews_with_images:
            images = review.get('images', [])
            if not images:
                continue
                
            is_duplicate_found = False
            
            for img_url in images:
                img = self.download_image(img_url)
                if not img:
                    continue
                
                try:
                    # Perceptual hash ile görüntünün anlamsal özetini çıkarıyoruz
                    # Bu sayede ufak kırpmalar ve filtreler phash değerini değiştirmez
                    h_obj = imagehash.phash(img)
                    h_str = str(h_obj)
                except Exception as e:
                    logger.error(f"pHash çıkarma hatası: {e}")
                    continue
                
                matched = False
                
                # ImageHash objelerinin farkını (hamming distance) hesaplayarak yakınlık bul
                for existing_h_str in self.hashes.keys():
                    existing_h_obj = imagehash.hex_to_hash(existing_h_str)
                    
                    # Hamming distance <= 5 ise görseller %95 aynıdır (kopya/çalıntı)
                    if h_obj - existing_h_obj <= 5:
                        self.hashes[existing_h_str].append(img_url)
                        matched = True
                        is_duplicate_found = True
                        break
                        
                if not matched:
                    self.hashes[h_str] = [img_url]
                    
            # Ek Mantık 1: Resim var ama yorum metni çok kısa veya boş
            text = review.get('text', '').strip()
            is_empty_text = len(text) < 3
            
            if is_duplicate_found:
                suspicious_list.append({
                    "text": text or "[Sadece Görsel]",
                    "reason": "Organize Bot Ağı Tespiti: Birebir kopya veya manipüle edilmiş (kırpılmış/filtrelenmiş) çalıntı görsel kullanımı."
                })
            elif is_empty_text and images:
                suspicious_list.append({
                    "text": text or "[Sadece Görsel]",
                    "reason": "Düşük Güvenlikli Değerlendirme: Betimleyici metin içermeyen şüpheli görsel paylaşımı."
                })
                
            # Ek Mantık 2: Gemini API ile ürünle alakasız görsel tespiti
            # Sadece ilk kopya olmayan görseli test et (performans için)
            if not is_duplicate_found and images:
                img_url_to_check = images[0]
                img_to_check = self.download_image(img_url_to_check)
                if img_to_check:
                    try:
                        if not hasattr(self, 'gemini_model'):
                            import os
                            import google.generativeai as genai
                            api_key = os.getenv("GEMINI_API_KEY")
                            if api_key:
                                genai.configure(api_key=api_key)
                                logger.info("Gemini Vision API modeli yükleniyor...")
                                self.gemini_model = genai.GenerativeModel('gemini-2.5-flash')
                            else:
                                logger.warning("GEMINI_API_KEY bulunamadı, yapay zeka görsel analizi atlanıyor.")
                                self.gemini_model = None
                                
                        if self.gemini_model:
                            prompt = (
                                "Bu görsel bir e-ticaret sitesindeki bir kullanıcı yorumundan alınmıştır. "
                                "Bu görselin türü nedir? Sadece şu kelimelerden BİRİNİ döndür: "
                                "'PRODUCT' (ürün, eşya, kargo paketi veya kutu), "
                                "'MEME' (internet şakası veya komik görsel), "
                                "'SELFIE' (insan yüzü veya selfie), "
                                "'SCREENSHOT' (sadece metin veya ekran görüntüsü), "
                                "'BLANK' (tamamen boş/karanlık görsel). "
                                "Cevabın sadece tek bir kelime olsun."
                            )
                            response = self.gemini_model.generate_content([prompt, img_to_check])
                            
                            if response and response.text:
                                result_label = response.text.strip().upper()
                                irrelevant_labels = ["MEME", "SELFIE", "SCREENSHOT", "BLANK"]
                                
                                if result_label in irrelevant_labels:
                                    tr_labels = {
                                        "MEME": "Meme/İnternet şakası",
                                        "SELFIE": "Selfie/Yüz fotoğrafı",
                                        "SCREENSHOT": "Ekran Görüntüsü/Metin",
                                        "BLANK": "Boş Görsel"
                                    }
                                    suspicious_list.append({
                                        "text": text or "[Sadece Görsel]",
                                        "reason": f"Alakasız Görsel Tespiti (Gemini AI): Yüklenen görselin ürünle ilgisiz olduğu tespit edildi ({tr_labels.get(result_label, result_label)}). Bot ağları tarafından puan manipülasyonu için rastgele görseller kullanılıyor olabilir."
                                    })
                    except Exception as ai_err:
                        logger.error(f"Gemini API görsel sınıflandırma hatası: {ai_err}")
                        self.gemini_model = None # Hata durumunda devre dışı bırak
                
        return suspicious_list
