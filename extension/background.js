// Decepta AI - Extension Background Worker
// Tarama işlemlerini arka planda yürüterek popup kapandığında işlemin kesilmesini önler.

let currentScanId = 0;
const MAX_REVIEWS_LIMIT = 250;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'startScan') {
        currentScanId++;
        const scanId = currentScanId;
        startScanInBackground(request.tabId, request.url, scanId)
            .then(() => console.log(`Arka plan tarama tamamlandı (Scan ID: ${scanId}).`))
            .catch(e => console.error(`Arka plan tarama hatası (Scan ID: ${scanId}):`, e));
        sendResponse({ success: true });
    } else if (request.action === 'cancelScan') {
        currentScanId++; // Mevcut scanId'yi geçersiz kılar, devam eden taramaları anında düşürür.
        console.log('[Decepta AI] Tarama iptal edildi.');
        
        // Cache'i anında temizle
        if (request.url) {
            const cleanUrl = request.url.split('?')[0].split('#')[0];
            chrome.storage.local.remove('decepta_cache_' + cleanUrl);
        }

        // Açık olan sekmedeki kaydırma işlemlerini durdurmak için storage bayrağını ayarla
        chrome.storage.local.set({ deceptaCancelScan: true });
        
        sendResponse({ success: true });
    }
    return true; // Asenkron response için gerekli
});

async function startScanInBackground(tabId, targetUrl, scanId) {
    // Yeni tarama başlarken iptal bayrağını temizle
    await chrome.storage.local.remove('deceptaCancelScan');

    let scanLogs = [];
    const logScan = (msg) => {
        console.log("[Decepta AI Log] " + msg);
        scanLogs.push(`[${new Date().toLocaleTimeString()}] ${msg}`);
    };
    
    try {
        const isTrendyol = targetUrl.includes('trendyol.com');
        const isHepsiburada = targetUrl.includes('hepsiburada.com');
        const isN11 = targetUrl.includes('n11.com');

        // ======== Sayfa 1'e Yönlendirme ve Temizleme Kontrolü ========
        if (isTrendyol) {
            const cleanUrl = targetUrl.split('?')[0].split('#')[0];
            const reviewsUrl = cleanUrl.includes('/yorumlar') ? cleanUrl : cleanUrl + '/yorumlar';
            
            // Trendyol'da temiz bir başlangıç ve scroll sıfırlaması için her zaman sayfayı reviewsUrl'e yönlendiriyoruz.
            targetUrl = reviewsUrl;
            await navigateTabToUrl(tabId, targetUrl, 3000);
        } else if (isHepsiburada) {
            const cleanUrl = targetUrl.split('?')[0].split('#')[0];
            const reviewsUrl = cleanUrl.includes('-yorumlari') ? cleanUrl : cleanUrl + '-yorumlari';
            
            // Hepsiburada'da SPA navigasyonu nedeniyle URL değişmeden sayfa 2, 3 vb. aktif kalmış veya
            // URL ?sayfa=N parametresiyle kirlenmiş olabilir. Temiz bir başlangıç için her zaman
            // sayfayı ana yorumlar sayfasına yönlendirip temiz bir reload gerçekleştiriyoruz.
            targetUrl = reviewsUrl;
            await navigateTabToUrl(tabId, targetUrl, 3000);
        } else {
            await new Promise(r => setTimeout(r, 1000));
        }
        
        // ======== Trendyol Scroll ========
        if (isTrendyol) {
            await chrome.scripting.executeScript({
                target: { tabId },
                func: async () => {
                    await new Promise(resolve => {
                        let totalScrolled = 0; const scrollStep = 600; const delayMs = 400;
                        const scrollDown = async () => {
                            const { deceptaCancelScan } = await chrome.storage.local.get('deceptaCancelScan');
                            if (deceptaCancelScan) return resolve();
                            window.scrollBy(0, scrollStep); totalScrolled += scrollStep;
                            if (totalScrolled < document.documentElement.scrollHeight) setTimeout(scrollDown, delayMs);
                            else setTimeout(resolve, 1500);
                        };
                        scrollDown();
                    });
                }
            });
            await new Promise(r => setTimeout(r, 2000));
        }
        
        // ======== Hepsiburada Scroll + Bekleme ========
        // ReviewCard'ların DOM'a eklenmesi ve görsellerin lazy-load edilmesi için scroll gerekli
        if (isHepsiburada) {
            // ReviewCard'ların render edilmesini bekle (max 8 saniye)
            await waitForReviewCards(tabId, 8000);
            
            // Yorum kartlarının tam yüklenmesi ve pagination barın render edilmesi için sayfayı aşağı kaydır
            await chrome.scripting.executeScript({
                target: { tabId },
                func: async () => {
                    await new Promise(resolve => {
                        let step = 0; const steps = 8;
                        const scroll = async () => {
                            const { deceptaCancelScan } = await chrome.storage.local.get('deceptaCancelScan');
                            if (deceptaCancelScan) return resolve();
                            step++;
                            // Her adımda sayfayı 1500px kaydır ve dinamik maksimum yüksekliğe scroll et
                            window.scrollBy(0, 1500);
                            window.scrollTo(0, document.documentElement.scrollHeight || document.body.scrollHeight);
                            if (step < steps) setTimeout(scroll, 400);
                            else setTimeout(resolve, 1000);
                        };
                        scroll();
                    });
                }
            });
            await new Promise(r => setTimeout(r, 1500));
        }
        
        // ======== n11 Redirection + Coordinated Scroll ========
        if (isN11) {
            const isReviewsPage = targetUrl.includes('product-reviews');
            if (!isReviewsPage) {
                logScan("n11 Yorum tabının yüklenmesi bekleniyor...");
                // Sayfayı hafifçe kaydırıp yorum tabını aktif etmek için ilk tabı ara ve tıklat
                await chrome.scripting.executeScript({
                    target: { tabId },
                    func: async () => {
                        const reviewTab = document.querySelector('#tabReviews, .tabPanelReviews, a[href="#reviews"], [data-testid="reviews-tab"]');
                        if (reviewTab) {
                            reviewTab.scrollIntoView({ behavior: 'instant', block: 'center' });
                            await new Promise(r => setTimeout(r, 400));
                            reviewTab.click();
                        } else {
                            window.scrollTo(0, document.body.scrollHeight * 0.4);
                        }
                    }
                }).catch(() => {});
                await new Promise(r => setTimeout(r, 1500));

                logScan("n11 'Tüm Yorumları Gör' linki DOM'dan taranıyor...");
                const reviewsUrlResult = await chrome.scripting.executeScript({
                    target: { tabId },
                    func: () => {
                        const linkEl = document.querySelector('a.product-reviews__link, a[href*="product-reviews"]');
                        if (linkEl && linkEl.getAttribute('href')) return linkEl.getAttribute('href');
                        const links = Array.from(document.querySelectorAll('a'));
                        const seeAllLink = links.find(el => el.textContent.includes('Tüm Yorumları Gör'));
                        return seeAllLink ? seeAllLink.getAttribute('href') : null;
                    }
                }).catch(() => null);

                const reviewsHref = reviewsUrlResult?.[0]?.result;
                if (reviewsHref) {
                    const reviewsUrl = 'https://www.n11.com' + reviewsHref;
                    logScan(`n11 Bağımsız yorumlar sayfasına yönlendiriliyor: ${reviewsUrl}`);
                    targetUrl = reviewsUrl;
                    await navigateTabToUrl(tabId, reviewsUrl, 3000);
                } else {
                    logScan("n11 'Tüm Yorumları Gör' bağlantısı bulunamadı, mevcut sayfada kalınarak devam ediliyor.");
                }
            }

            // n11 standalone reviews sayfasında yorumların infinite scroll ile yüklenmesini sağla
            logScan("n11 Yorum sayfasında yavaşça aşağı kaydırılarak yorumların yüklenmesi bekleniyor...");
            await chrome.scripting.executeScript({
                target: { tabId },
                func: async () => {
                    await new Promise(resolve => {
                        let step = 0; const steps = 25;
                        const scroll = async () => {
                            const { deceptaCancelScan } = await chrome.storage.local.get('deceptaCancelScan');
                            if (deceptaCancelScan) return resolve();
                            step++;
                            window.scrollBy(0, 800);
                            if (step < steps) setTimeout(scroll, 200);
                            else setTimeout(resolve, 1500);
                        };
                        scroll();
                    });
                }
            }).catch(() => {});
            await new Promise(r => setTimeout(r, 1500));
        }

        // ======== Hepsiburada Pagination ========
        let hbStats = null;
        let hbTotalReviewCount = 0;
        if (isHepsiburada) {
            hbStats = await scanHepsiburadaAllPages(tabId, targetUrl, logScan, scanId);
            hbTotalReviewCount = hbStats.detailedReviews ? hbStats.detailedReviews.length : 0;
        }

        if (scanId !== currentScanId) {
            console.warn(`[Decepta AI] Scan ID ${scanId} iptal edildiği için durduruluyor.`);
            return;
        }
        
        // ======== Veri Çekme ========
        // Sekme kapanmışsa veya yoksa hatayı yakala
        let results;
        try {
            results = await chrome.scripting.executeScript({
                target: { tabId },
                files: ['content.js']
            });
        } catch (scriptErr) {
            if (scriptErr.message.includes('No tab with id')) {
                throw new Error("Tarama sırasında sekme kapatıldı.");
            }
            throw scriptErr;
        }
        
        const pageData = results[0]?.result;
        if (!pageData || !pageData.extracted_data) throw new Error("Veri çekilemedi veya sayfa engelledi.");
        
        const ed = pageData.extracted_data;

        if (isHepsiburada) {
            // Yorum sayısı: Eklenti çıktısında QA uyumu sağlamak için resmi yorum sayısını koruyoruz.
            // Eğer bulunamadıysa taranan toplam yorum sayısını (metinli + fotoğraflı) kullanıyoruz.
            const officialReviewsCount = ed.total_reviews || 0;
            if (officialReviewsCount === 0) {
                ed.total_reviews = hbTotalReviewCount;
            }
            
            // Tüm sayfalar taranarak biriktirilen eşsiz yorumları inject et
            if (hbStats && hbStats.comments && hbStats.comments.length > 0) {
                ed.comments = hbStats.comments;
                ed.detailed_reviews = hbStats.detailedReviews;
            }
        }
        
        // 250 Yorum Limiti (Tüm platformlar için)
        // Eğer DOM üzerinden 250'den fazla yorum toplandıysa, backend'in yapacağı gibi eklenti de 250'den sonrasını keser
        if (ed.detailed_reviews && ed.detailed_reviews.length > MAX_REVIEWS_LIMIT) {
            ed.detailed_reviews = ed.detailed_reviews.slice(0, MAX_REVIEWS_LIMIT);
            ed.comments = ed.comments.slice(0, MAX_REVIEWS_LIMIT);
        }
        
        // Fotoğraflı Yorum Sayısı: Frontend/DOM'dan gelen fotoğraf adedini değil, 
        // doğrudan backend gibi fotoğraf içeren YORUM sayısını (limitlenmiş liste üzerinden) hesapla
        if (ed.detailed_reviews) {
            ed.photo_reviews_count = ed.detailed_reviews.filter(r => (r.images && r.images.length > 0) || r.hasPhoto).length;
        }

        // ======== Debug UI Oluştur ========
        const photoCount = ed.photo_reviews_count || 0;
        let debugHtml = `
            <b>🔍 Eklenti Çıktısı (v10):</b><br>
            📊 Puan: <b>${ed.score}</b> (${ed.debug_source || '?'})<br>
            📝 Değerlendirme: <b>${ed.total_ratings}</b><br>
            💬 Yorum: <b>${ed.total_reviews}</b><br>
            📸 Fotoğraflı yorum: <b>${photoCount}</b>
        `;
        if (isHepsiburada) debugHtml += `<br>📄 HB tarama: <b>${hbTotalReviewCount} yorum</b> (250 limitli)`;
        // Tarama günlüklerini ekle!
        if (scanLogs.length > 0) {
            debugHtml += `<br><br><b>📋 Tarama Günlüğü:</b><br><div style="font-size:10px; max-height:160px; overflow-y:auto; background:#1e293b; color:#cbd5e1; padding:6px; border-radius:4px; font-family:monospace; text-align:left; line-height:1.3; border: 1px solid #475569; white-space: nowrap;">${scanLogs.join('<br>')}</div>`;
        }
        // Yorum bulunamadı uyarısı: Sadece değerlendirme de yoksa göster (sadece yıldız-only geçerli bir durum)
        if (ed.total_reviews === 0 && ed.comments.length === 0 && ed.total_ratings === 0) debugHtml += `<br><br>⚠️ <b>Yorum bulunamadı.</b>`;
        
        // ======== Backend'e Gönder ========
        const postBody = { url: targetUrl, extracted_data: ed };
        console.log('[Decepta AI] Backend\'e gönderilen:', postBody);
        
        let successHtml = '';
        try {
            const response = await fetch('http://127.0.0.1:8000/api/v1/scan', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(postBody)
            });
            
            if (!response.ok) throw new Error("Backend hatası: " + response.status);
            const data = await response.json();
            successHtml = `✅ Başarılı!<br><a href="http://localhost:5173/?taskId=${data.task_id}" target="_blank" style="color:#3b82f6;">Sonuçları Görmek İçin Tıkla</a>`;
        } catch (fetchErr) {
            console.warn("[Decepta AI] Backend fetch hatası yoksayılıyor:", fetchErr);
            successHtml = `⚠️ Tarama tamamlandı ama yerel sunucuya kaydedilemedi.<br><span style="font-size:10px; color:#ef4444;">Hata: ${fetchErr.message}</span>`;
        }
        
        // ======== Cache'e Kaydet ========
        const cacheKey = 'decepta_cache_' + targetUrl.split('?')[0].split('#')[0];
        
        if (scanId !== currentScanId) return; // İptal edildiyse cache'e kaydetme!
        
        await chrome.storage.local.set({ [cacheKey]: {
            status: 'completed',
            debugHtml: debugHtml,
            successHtml: successHtml,
            timestamp: Date.now()
        }});
        
    } catch (err) {
        const errMsg = String(err.message || err);
        const isCancelledOrClosed = errMsg.includes('No tab with id') || 
                                    errMsg.includes('Tarama kullanıcı tarafından iptal edildi') ||
                                    errMsg.includes('Tarama sırasında sekme kapatıldı') ||
                                    errMsg.includes('Frame with ID 0 was removed') ||
                                    errMsg.includes('The frame was removed');
        
        if (isCancelledOrClosed) {
            console.log(`[Decepta AI Background] Scan ID ${scanId} durduruldu/sekme kapandı:`, errMsg);
        } else {
            console.error(`[Decepta AI Background] Scan ID ${scanId}:`, err);
        }
        
        if (scanId !== currentScanId) return; // İptal edilmişse error olarak bile cache'e kaydetme!
        
        const cacheKey = 'decepta_cache_' + targetUrl.split('?')[0].split('#')[0];
        await chrome.storage.local.set({ [cacheKey]: {
            status: 'error',
            errorMsg: isCancelledOrClosed ? "⚠️ Tarama iptal edildi veya sekme kapatıldı." : "❌ " + err.message,
            timestamp: Date.now()
        }});
    }
}

// ============================================================
// YARDIMCI FONKSİYONLAR
// ============================================================
async function waitForPageLoad(tabId, maxWaitMs = 15000, extraDelayMs = 3000) {
    await new Promise(resolve => {
        const checkLoaded = setInterval(async () => {
            try {
                const result = await chrome.scripting.executeScript({
                    target: { tabId },
                    func: () => document.readyState
                });
                if (result[0]?.result === 'complete') {
                    clearInterval(checkLoaded);
                    setTimeout(resolve, extraDelayMs);
                }
            } catch(e) {}
        }, 500);
        setTimeout(() => { clearInterval(checkLoaded); resolve(); }, maxWaitMs);
    });
}

// Sekmeyi verilen URL'e yönlendirir ve sayfa tamamen yüklenene kadar (status === complete) asenkron olarak bekler.
// Bu sayede eski sayfanın state kirliliklerinden kaynaklanan veya hızlı yüklenmelerde oluşan tüm yarış durumları önlenir.
async function navigateTabToUrl(tabId, url, extraDelayMs = 3000) {
    return new Promise((resolve) => {
        let resolved = false;
        const listener = (id, changeInfo) => {
            if (id === tabId && changeInfo.status === 'complete') {
                chrome.tabs.onUpdated.removeListener(listener);
                if (!resolved) {
                    resolved = true;
                    setTimeout(resolve, extraDelayMs);
                }
            }
        };
        chrome.tabs.onUpdated.addListener(listener);
        
        chrome.tabs.update(tabId, { url }).then(() => {
            // Güvenlik zamanlayıcısı (10 saniye)
            setTimeout(() => {
                chrome.tabs.onUpdated.removeListener(listener);
                if (!resolved) {
                    resolved = true;
                    resolve();
                }
            }, 10000);
        }).catch(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            if (!resolved) {
                resolved = true;
                resolve();
            }
        });
    });
}

// Hepsiburada ReviewCard'larının DOM'da görünmesini bekler
async function waitForReviewCards(tabId, maxWaitMs = 8000) {
    await new Promise(resolve => {
        const startTime = Date.now();
        const check = setInterval(async () => {
            try {
                const result = await chrome.scripting.executeScript({
                    target: { tabId },
                    func: () => document.querySelectorAll('#hermes-voltran-comments [class*="ReviewCard"], .paginationContentHolder [class*="ReviewCard"], [class*="ReviewList"] [class*="ReviewCard"]').length
                });
                const count = result[0]?.result || 0;
                if (count > 0 || Date.now() - startTime > maxWaitMs) {
                    clearInterval(check);
                    resolve();
                }
            } catch(e) {
                clearInterval(check);
                resolve();
            }
        }, 500);
        setTimeout(() => { clearInterval(check); resolve(); }, maxWaitMs + 500);
    });
}

async function waitForPageTransition(tabId, allSeenSigs, maxWaitMs = 5000, scanId = 0) {
    const startTime = Date.now();
    return new Promise(resolve => {
        const check = setInterval(async () => {
            if (scanId !== 0 && scanId !== currentScanId) {
                clearInterval(check);
                resolve(false);
                return;
            }
            try {
                const stats = await getReviewSignaturesOnPage(tabId);
                const firstCardSig = stats?.reviews?.[0]?.sig;
                
                if (firstCardSig && !allSeenSigs.has(firstCardSig)) {
                    // Sadece gerçek (tarih içeren) kartların gelmesini bekle, skeleton loader'ları geç
                    const isRealCard = stats.reviews[0].rawText && (
                        stats.reviews[0].rawText.includes('Ocak') ||
                        stats.reviews[0].rawText.includes('Şubat') ||
                        stats.reviews[0].rawText.includes('Mart') ||
                        stats.reviews[0].rawText.includes('Nisan') ||
                        stats.reviews[0].rawText.includes('Mayıs') ||
                        stats.reviews[0].rawText.includes('Haziran') ||
                        stats.reviews[0].rawText.includes('Temmuz') ||
                        stats.reviews[0].rawText.includes('Ağustos') ||
                        stats.reviews[0].rawText.includes('Eylül') ||
                        stats.reviews[0].rawText.includes('Ekim') ||
                        stats.reviews[0].rawText.includes('Kasım') ||
                        stats.reviews[0].rawText.includes('Aralık') ||
                        stats.reviews[0].rawText.includes('Pzt') ||
                        stats.reviews[0].rawText.includes('Sal') ||
                        stats.reviews[0].rawText.includes('Çar') ||
                        stats.reviews[0].rawText.includes('Per') ||
                        stats.reviews[0].rawText.includes('Cum') ||
                        stats.reviews[0].rawText.includes('Cmt') ||
                        stats.reviews[0].rawText.includes('Paz')
                    );
                    if (isRealCard) {
                        clearInterval(check);
                        resolve(true);
                        return;
                    }
                }
                
                if (Date.now() - startTime > maxWaitMs) {
                    clearInterval(check);
                    resolve(false);
                }
            } catch(e) {
                // SPA yüklenme anındaki scripting hatalarını yoksay
            }
        }, 200);
    });
}


async function scanHepsiburadaAllPages(tabId, baseUrl, logScan = console.log, scanId = 0) {
    let uniquePhotos = new Set();
    let uniqueTexts = new Set();
    let allReviewsMap = new Map(); // sig -> { text, images }
    let allSeenSigs = new Set(); // Global benzersiz yorum imzaları
    
    logScan("Hepsiburada çoklu sayfa tarama algoritması başladı.");
    try {
        // ---- Sayfalama Elemanlarının DOM'a Eklenmesini Bekle ----
        logScan("Sayfalama elemanlarının DOM'da görünmesi bekleniyor...");
        await new Promise(resolve => {
            const startTime = Date.now();
            const check = setInterval(async () => {
                try {
                    const result = await chrome.scripting.executeScript({
                        target: { tabId },
                        func: () => {
                            const holder = document.querySelector('.paginationBarHolder, [class*="PaginationBar"]');
                            const overlay = document.querySelector('.paginationOverlay');
                            return !!(holder || overlay);
                        }
                    });
                    if (result[0]?.result || Date.now() - startTime > 5000) {
                        clearInterval(check);
                        resolve();
                    }
                } catch(e) {
                    clearInterval(check);
                    resolve();
                }
            }, 250);
        });

        // ---- Sayfa script'inden fotoğraf sayısını al (en güvenilir kaynak) ----
        // Hepsiburada review sayfası, template URL'leri script state'inde önceden yükler.
        const scriptPhotoResult = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
                const html = document.documentElement.innerHTML;
                const matches = html.match(/usercontents\/s\/0\/\{size\}\/([a-f0-9-]+)\.jpg/g) || [];
                const uniqueIds = new Set(matches.map(m => m.split('/').pop()));
                return uniqueIds.size;
            }
        });
        const scriptPhotoCount = scriptPhotoResult[0]?.result || 0;
        logScan(`Sayfa HTML script state'inden tespit edilen eşsiz fotoğraf sayısı: ${scriptPhotoCount}`);
        
        // ---- Değerlendirme Sayısını Çekerek Sayfa Sayısını Matematiksel Olarak Hesapla ----
        logScan("React productState/utagData üzerinden toplam değerlendirme sayısı okunuyor...");
        const ratingsCountResult = await chrome.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            func: () => {
                // Sayfalama toplam değerlendirme (star+comment) sayısına göre yapıldığı için öncelikle DOM'dan ratingCount çekiyoruz.
                const selectors = [
                    '[itemprop="ratingCount"]',
                    '[class*="ReviewSummary"] [class*="count"]',
                    '.total-review-count',
                    '.rvw-cnt-tx',
                    'a.reviews-summary-reviews-detail b',
                    '[itemprop="reviewCount"]'
                ];
                for (const sel of selectors) {
                    const el = document.querySelector(sel);
                    if (el) {
                        const text = el.getAttribute('content') || el.innerText || '';
                        const m = text.match(/(\d[\d.]*)/);
                        if (m) return parseInt(m[1].replace(/\./g, ''));
                    }
                }
                
                // Fallback to window.__INITIAL_STATE__
                if (window.__INITIAL_STATE__ && window.__INITIAL_STATE__.productState?.product?.reviews) {
                    const rev = window.__INITIAL_STATE__.productState.product.reviews;
                    return rev.totalRatingCount || rev.customerReviewCount || 0;
                }
                
                if (window.utagData && window.utagData.review_count) {
                    return parseInt(window.utagData.review_count);
                }
                const scripts = document.querySelectorAll('script');
                for (const script of scripts) {
                    const text = script.textContent || '';
                    if (text.includes('productState') && text.includes('customerReviewCount')) {
                        const match = text.match(/"customerReviewCount"\s*:\s*(\d+)/);
                        if (match) return parseInt(match[1]);
                    }
                    if (text.includes('review_count')) {
                        const match = text.match(/["']?review_count["']?\s*[:=]\s*["']?(\d+)/);
                        if (match) return parseInt(match[1]);
                    }
                }
                return 0;
            }
        });
        const ratingsCount = ratingsCountResult[0]?.result || 0;
        logScan(`Okunan toplam değerlendirme adedi: ${ratingsCount}`);
        const calculatedPages = ratingsCount > 0 ? Math.ceil(ratingsCount / 10) : 1;
        logScan(`Değerlendirme sayısına göre hesaplanan sayfa sayısı: ${calculatedPages}`);

        // ---- Pagination tespiti ----
        logScan("DOM'daki sayfa butonlarından maksimum sayfa sayısı aranıyor...");
        const pageCountResult = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
                const holder = document.querySelector('.paginationBarHolder, [class*="PaginationBar"]');
                let maxPage = 1;
                if (holder) {
                    holder.querySelectorAll('a, button, span, li, div').forEach(el => {
                        const txt = (el.innerText || el.textContent || '').trim();
                        const num = parseInt(txt);
                        if (!isNaN(num) && num > 0 && num < 500 && num > maxPage) maxPage = num;
                    });
                }
                document.querySelectorAll('[data-testid*="page"], [class*="PageNumber"], [class*="pageNumber"], [class*="PageHolder"]').forEach(el => {
                    const txt = (el.innerText || '').trim();
                    const num = parseInt(txt);
                    if (!isNaN(num) && num > 0 && num < 500 && num > maxPage) maxPage = num;
                });
                return maxPage;
            }
        });
        
        const totalPages = Math.min(Math.max(pageCountResult[0]?.result || 1, calculatedPages), 50);
        logScan(`DOM'dan okunan sayfa adedi: ${pageCountResult[0]?.result || 1}`);
        logScan(`Tarama yapılacak nihai Toplam Sayfa Sayısı: ${totalPages}`);
        
        // ---- Sayfa 1'i en yukarı al ----
        await chrome.scripting.executeScript({
            target: { tabId },
            func: () => window.scrollTo(0, 0)
        }).catch(() => {});
        await new Promise(r => setTimeout(r, 400));
        
        logScan("Sayfa 1'deki yorumlar analiz ediliyor...");
        await scrollAndAccumulateReviews(tabId, uniquePhotos, uniqueTexts, allReviewsMap, allSeenSigs, 1);
        logScan(`Sayfa 1 tamamlandı. Toplanan metinli yorum: ${uniqueTexts.size}, fotoğraflı: ${uniquePhotos.size}`);
        
        // 250 yorum limiti kontrolü — Sayfa 1 sonrası bile aşıldıysa devam etme
        let reachedLimit = allReviewsMap.size >= MAX_REVIEWS_LIMIT;
        if (reachedLimit) {
            logScan(`[Limit] Sayfa 1'de bile ${MAX_REVIEWS_LIMIT} yorum limitine ulaşıldı. Ek sayfa taranmayacak.`);
        }
        
        for (let page = 2; page <= totalPages; page++) {
            // İptal kontrolü
            if (scanId !== currentScanId) {
                logScan(`[İptal] Kullanıcı taramayı durdurdu. Sayfa ${page - 1}'e kadar toplanan veriler gönderilecek ancak ana akışta işlem iptal edilecek.`);
                break;
            }
            // 250 yorum hard limiti
            if (allReviewsMap.size >= MAX_REVIEWS_LIMIT) {
                logScan(`[Limit] ${MAX_REVIEWS_LIMIT} yorum limitine ulaşıldı (toplam: ${allReviewsMap.size}). Tarama sonlandırılıyor.`);
                break;
            }
            
            try {
                // Her sayfa için doğrudan URL'ye yönlendirerek temiz ve kararlı bir sayfa yüklemesi sağlıyoruz.
                const pageUrl = baseUrl.split('?')[0].split('#')[0] + '?sayfa=' + page;
                logScan(`Sayfa ${page} yönlendirmesi başlatılıyor...`);
                await navigateTabToUrl(tabId, pageUrl, 2000);
                
                logScan(`Sayfa ${page} geçişinin fiziksel olarak gerçekleşmesi bekleniyor...`);
                await waitForPageTransition(tabId, allSeenSigs, 6000, scanId);
                
                // Sayfa değiştiğine göre adım adım kaydırarak Sayfa N'deki tüm yorumları oku
                logScan(`Sayfa ${page} yorumları analiz ediliyor...`);
                const beforeTextsCount = uniqueTexts.size;
                const beforePhotosCount = uniquePhotos.size;
                const pageResult = await scrollAndAccumulateReviews(tabId, uniquePhotos, uniqueTexts, allReviewsMap, allSeenSigs, page, scanId);
                
                const addedTexts = uniqueTexts.size - beforeTextsCount;
                const addedPhotos = uniquePhotos.size - beforePhotosCount;
                
                logScan(`Sayfa ${page} tamamlandı. Eklenen eşsiz yorum sayısı: ${addedTexts}, fotoğraflı: ${addedPhotos}`);
                
                if (pageResult.textOrPhotoCount === 0) {
                    logScan(`[Erken Çıkış] Sayfa ${page}'de hiç yazılı veya fotoğraflı yorum yok (yalnızca yıldızlı değerlendirmeler başladı). Tarama sonlandırılıyor.`);
                    break;
                }
            } catch(e) {
                console.error("Pagination hatası", e);
                break;
            }
        }
        
        let finalPhotoCount = uniquePhotos.size;

        // Map'i listelere çevir
        let commentsList = [];
        let detailedReviewsList = [];
        allReviewsMap.forEach((val) => {
            if (val.text && val.text.length > 0) {
                commentsList.push(val.text);
            }
            detailedReviewsList.push({ text: val.text || "", images: val.images || [], hasPhoto: val.hasPhoto || false });
        });

        return { 
            photoCount: finalPhotoCount, 
            textReviewCount: uniqueTexts.size,
            comments: commentsList,
            detailedReviews: detailedReviewsList
        };
    } catch(e) {
        console.error("scanHepsiburadaAllPages error:", e);
    }
    
    return { photoCount: uniquePhotos.size, textReviewCount: uniqueTexts.size, comments: [], detailedReviews: [] };
}

async function scrollAndAccumulateReviews(tabId, uniquePhotos, uniqueTexts, allReviewsMap, allSeenSigs, pageNum, scanId = 0) {
    let addedAnyNew = false;
    let pageReviews = []; // Görülen tüm benzersiz yorumlar
    let seenSigs = new Set();
    
    const processStats = (sList) => {
        if (!sList || !sList.reviews) return;
        sList.reviews.forEach(r => {
            const pageSig = pageNum + '_' + r.sig;
            const photoKey = pageSig + '_photo';
            
            if (!seenSigs.has(r.sig)) {
                seenSigs.add(r.sig);
                pageReviews.push(r);
            }
            allSeenSigs.add(r.sig); // Global transition kontrolü için ham imzayı koru
            
            if (r.hasPhoto) {
                if (!uniquePhotos.has(photoKey)) {
                    uniquePhotos.add(photoKey);
                    addedAnyNew = true;
                }
            }
            if (r.hasText) {
                if (!uniqueTexts.has(pageSig)) {
                    uniqueTexts.add(pageSig);
                    addedAnyNew = true;
                }
            }
            if ((r.hasText || r.hasPhoto) && !allReviewsMap.has(pageSig)) {
                allReviewsMap.set(pageSig, { text: r.text, images: r.images, hasPhoto: r.hasPhoto });
                addedAnyNew = true;
            }
        });
    };
    
    // 1. En yukarı kaydır ve ilk kartları oku
    await chrome.scripting.executeScript({
        target: { tabId },
        func: () => window.scrollTo(0, 0)
    }).catch(() => {});
    await new Promise(r => setTimeout(r, 400));
    
    let stats = await getReviewSignaturesOnPage(tabId);
    processStats(stats);
    
    // 2. Adım adım aşağı kaydır ve her adımda oku
    const steps = 10;
    for (let i = 0; i < steps; i++) {
        if (scanId !== 0 && scanId !== currentScanId) break; // ANINDA İPTAL
        await chrome.scripting.executeScript({
            target: { tabId },
            func: () => window.scrollBy(0, 750)
        }).catch(() => {});
        
        await new Promise(r => setTimeout(r, 250)); // React Virtualized render ve stabilizasyon süresi
        stats = await getReviewSignaturesOnPage(tabId);
        processStats(stats);
    }
    
    // 3. En aşağı kaydır ve son durumu oku
    if (scanId === 0 || scanId === currentScanId) {
        await chrome.scripting.executeScript({
            target: { tabId },
            func: () => window.scrollTo(0, document.documentElement.scrollHeight || document.body.scrollHeight)
        }).catch(() => {});
        await new Promise(r => setTimeout(r, 200));
        stats = await getReviewSignaturesOnPage(tabId);
        processStats(stats);
    }
    
    const textOrPhotoCount = pageReviews.filter(r => r.hasText || r.hasPhoto).length;
    
    return { addedAnyNew, textOrPhotoCount };
}

async function getReviewSignaturesOnPage(tabId) {
    try {
        const result = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
                 // Sadece ÜST SEVİYE ReviewCard'ları al (parent'ı ReviewCard olmayan)
                 // Böylece iç içe elemanlar nedeniyle tekrarlanan sayım önlenir
                 const allCards = document.querySelectorAll('#hermes-voltran-comments [class*="ReviewCard"], .paginationContentHolder [class*="ReviewCard"], [class*="ReviewList"] [class*="ReviewCard"]');
                 const topLevelCards = Array.from(allCards).filter(card => {
                     return !card.parentElement?.className?.includes('ReviewCard');
                 });
                
                let photoSigs = [];
                let textSigs = [];
                let reviews = [];
                
                topLevelCards.forEach(card => {
                    const cardText = (card.innerText || '').trim();
                    
                    // Hepsiburada için yüksek hassasiyetli yorum metni seçici
                    const textSelectors = [
                        '[itemprop="description"]',
                        '[class*="review-comment"]',
                        'span[style*="text-align"]',
                        'span:not([class])',
                        '[class*="ReviewCard-module"] p',
                        'p'
                    ];
                    let extractedText = '';
                    for (const sel of textSelectors) {
                        const el = card.querySelector(sel);
                        if (el && el.innerText.trim().length > 0) {
                            extractedText = el.innerText.trim();
                            break;
                        }
                    }
                    const hasReviewText = extractedText.length > 0;
                    
                    // Kullanıcı görsellerini topla
                    let imgs = [];
                    card.querySelectorAll('img').forEach(img => {
                        const src = img.src || img.dataset?.src || '';
                        if (src && (src.includes('usercontents') || src.includes('review-images')) && !imgs.includes(src)) {
                            imgs.push(src);
                        }
                    });

                    // Kullanıcı meta-verilerini çek (isim ve tarih)
                    const userNameEl = card.querySelector('meta[content]');
                    const userName = userNameEl ? userNameEl.getAttribute('content').trim() : '';

                    let reviewDate = '';
                    const spanEls = card.querySelectorAll('span[content]');
                    for (const span of spanEls) {
                        const contentVal = span.getAttribute('content') || '';
                        if (contentVal.includes('-') && contentVal.length === 10) {
                            reviewDate = contentVal.trim();
                            break;
                        }
                    }

                    // Yorum kartı olmayan (satıcı reklamı/bilgisi vb. gibi ReviewCard sınıfını paylaşan) öğeleri filtrele
                    if (!userName && !reviewDate) {
                        return;
                    }

                    // Eşsiz ve stabil imza üretimi: Kullanıcı adı + tarih + yorum metni + tüm kart metni
                    // Böylece aynı gün aynı ismi (örn. Kullanıcı) ve aynı yorumu paylaşan farklı işlemler çakışmaz,
                    // taranan fiziksel yorum sayısı 100% doğru ve eksiksiz çıkar.
                    const cleanCardText = cardText.replace(/\s+/g, ' ').trim();
                    let sig = '';
                    if (userName && reviewDate) {
                        sig = userName + '_' + reviewDate + '_' + extractedText.trim() + '_' + cleanCardText;
                    } else {
                        sig = cleanCardText;
                    }
                    
                    // Hepsiburada için yüksek hassasiyetli fotoğraf tespiti
                    // ÖNEMLİ: height="64px" count=1 sadece boş bir container placeholder'dır.
                    // Gerçek fotoğraf thumbnail'ları için count > 1 gereklidir.
                    const h64Count = card.querySelectorAll('[height="64px"]').length;
                    const w80Count = card.querySelectorAll('[width="80"]').length;
                    let hasUserPhoto = h64Count > 0 || w80Count > 0;
                    if (!hasUserPhoto) {
                        card.querySelectorAll('img').forEach(img => {
                            const src = img.src || img.dataset?.src || '';
                            if (src.includes('usercontents') || src.includes('review-images')) hasUserPhoto = true;
                        });
                    }
                    
                    // Sadece metin veya fotoğraf barındıran "gerçek yorum" kartlarını imzala
                    if (hasReviewText) textSigs.push(sig);
                    if (hasUserPhoto) photoSigs.push(sig + '_photo');
                    
                    reviews.push({
                        text: extractedText,
                        images: imgs,
                        sig: sig,
                        hasPhoto: hasUserPhoto,
                        hasText: hasReviewText,
                        rawText: cardText
                    });
                });
                return { photoSigs, textSigs, reviews };
            }
        });
        return result[0]?.result || { photoSigs: [], textSigs: [], reviews: [] };
    } catch (e) {
        console.warn("[Decepta AI] getReviewSignaturesOnPage executeScript hatası yoksayılıyor:", e);
        return { photoSigs: [], textSigs: [], reviews: [] };
    }
}
