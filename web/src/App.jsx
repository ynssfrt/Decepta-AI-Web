import { useState, useEffect, useRef } from 'react'
import ForceGraph2D from 'react-force-graph-2d';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, Legend, ResponsiveContainer } from 'recharts';
import './App.css'

function App() {
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [showResults, setShowResults] = useState(false);

    const [taskId, setTaskId] = useState(null);
    const [progress, setProgress] = useState(0);
    const [currentStep, setCurrentStep] = useState('');
    const [errorMsg, setErrorMsg] = useState('');

    const [analysisResult, setAnalysisResult] = useState(null);
    const [currentTab, setCurrentTab] = useState('live'); // 'live' veya 'history'
    const [historyData, setHistoryData] = useState([]);
    const [isLoadingHistory, setIsLoadingHistory] = useState(false);
    const [expandedHistoryId, setExpandedHistoryId] = useState(null);

    const API_BASE_URL = 'http://127.0.0.1:8000/api/v1/scan';
    const API_HISTORY_URL = 'http://127.0.0.1:8000/api/v1/history';

    useEffect(() => {
        // Extension üzerinden gelen task_id'yi yakala
        const params = new URLSearchParams(window.location.search);
        const urlTaskId = params.get('taskId');
        
        if (urlTaskId && !taskId) {
            setTaskId(urlTaskId);
            setIsAnalyzing(true);
            setCurrentStep('Veriler işleniyor...');
            // URL'deki taskId'yi temizle (Sonsuz döngüyü ve sayfa sıfırlanmasını engeller)
            window.history.replaceState({}, document.title, window.location.pathname);
        }

        let intervalId;

        if (taskId && isAnalyzing) {
            intervalId = setInterval(async () => {
                try {
                    const res = await fetch(`${API_BASE_URL}/${taskId}`);
                    if (!res.ok) throw new Error("Durum kontrolünde hata.");

                    const data = await res.json();

                    setProgress(data.progress_percentage);
                    setCurrentStep(data.current_step);

                    if (data.status === 'COMPLETED') {
                        setIsAnalyzing(false);
                        setAnalysisResult(data.result);
                        setShowResults(true);
                        setTaskId(null);
                        clearInterval(intervalId);
                    } else if (data.status === 'FAILED') {
                        throw new Error(data.error_message || "Sunucu hatası.");
                    }
                } catch (err) {
                    setErrorMsg(err.message || "Bağlantı koptu.");
                    setIsAnalyzing(false);
                    setTaskId(null);
                    clearInterval(intervalId);
                }
            }, 2000);
        }

        return () => {
            if (intervalId) clearInterval(intervalId);
        };
    }, [taskId, isAnalyzing]);

    // Geçmiş sekmesine tıklandığında verileri çek
    useEffect(() => {
        if (currentTab === 'history') {
            fetchHistory();
        }
    }, [currentTab]);

    const fetchHistory = async () => {
        setIsLoadingHistory(true);
        try {
            const res = await fetch(API_HISTORY_URL);
            if (!res.ok) throw new Error("Geçmiş verileri alınamadı.");
            const data = await res.json();
            setHistoryData(data);
        } catch (err) {
            console.error(err);
        } finally {
            setIsLoadingHistory(false);
        }
    };

    const toggleHistoryDetail = (id) => {
        if (expandedHistoryId === id) setExpandedHistoryId(null);
        else setExpandedHistoryId(id);
    };

    const deleteHistoryItem = async (id) => {
        if (!window.confirm("Bu taramayı silmek istediğinize emin misiniz?")) return;
        try {
            const res = await fetch(`${API_HISTORY_URL}/${id}`, { method: 'DELETE' });
            if (res.ok) {
                setHistoryData(prev => prev.filter(item => item.id !== id));
            }
        } catch (err) {
            console.error(err);
        }
    };

    const deleteAllHistory = async () => {
        if (!window.confirm("Tüm geçmişi silmek istediğinize emin misiniz? Bu işlem geri alınamaz.")) return;
        try {
            const res = await fetch(API_HISTORY_URL, { method: 'DELETE' });
            if (res.ok) {
                setHistoryData([]);
            }
        } catch (err) {
            console.error(err);
        }
    };

    return (
        <div className="dashboard-container">
            <header>
                <h1>Decepta AI</h1>
                <p>B2B Analist Paneli & Gerçek Zamanlı DOM Kazıma</p>
                
                <div className="nav-tabs">
                    <button 
                        className={`tab-btn ${currentTab === 'live' ? 'active' : ''}`}
                        onClick={() => setCurrentTab('live')}
                    >
                        Canlı Analiz
                    </button>
                    <button 
                        className={`tab-btn ${currentTab === 'history' ? 'active' : ''}`}
                        onClick={() => setCurrentTab('history')}
                    >
                        Geçmiş Taramalar
                    </button>
                </div>
            </header>

            <main>
                {currentTab === 'live' && (
                    <>
                        {!isAnalyzing && !showResults && (
                            <div className="waiting-container">
                                <div className="radar-wrapper">
                                    <div className="radar-ring"></div>
                                    <div className="radar-ring"></div>
                                    <div className="radar-ring"></div>
                                    <div className="radar-core">📡</div>
                                </div>
                                <div className="waiting-text">
                                    <h2>Sistem Hazır</h2>
                                    <p>Tarayıcı eklentisinden analiz verisi bekleniyor. Lütfen Trendyol veya Hepsiburada üzerinde bir ürün sayfasına gidip eklentiyi çalıştırın.</p>
                                </div>
                                
                                <div className="status-cards">
                                    <div className="status-card">
                                        <div className="val">24.5K</div>
                                        <div className="lbl">Bugün İncelenen Yorum</div>
                                    </div>
                                    <div className="status-card">
                                        <div className="val">1,240</div>
                                        <div className="lbl">Yakalanan Bot</div>
                                    </div>
                                    <div className="status-card">
                                        <div className="val">%99.8</div>
                                        <div className="lbl">Sistem Uptime</div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {errorMsg && (
                            <div style={{ color: "var(--accent-red)", textAlign: "center", marginBottom: "2rem", background: "rgba(239, 68, 68, 0.1)", padding: "1rem", borderRadius: "10px" }}>
                                ❌ {errorMsg}
                            </div>
                        )}

                        {isAnalyzing && (
                            <div className="glass-card" style={{ marginBottom: '2rem', textAlign: 'center' }}>
                                <h3 style={{ color: 'var(--accent-blue)', marginBottom: '1rem' }}>{currentStep}</h3>
                                <div style={{ background: 'var(--bg-dark)', borderRadius: '10px', height: '20px', overflow: 'hidden' }}>
                                    <div style={{
                                        background: 'linear-gradient(90deg, var(--accent-blue), var(--accent-green))',
                                        height: '100%',
                                        width: `${progress}%`,
                                        transition: 'width 0.5s ease'
                                    }} />
                                </div>
                                <p style={{ marginTop: '0.5rem', color: 'var(--text-muted)' }}>%{progress} Tamamlandı</p>
                            </div>
                        )}

                        {showResults && analysisResult && (
                            <>
                                {/* Metrikler */}
                                <div className="results-grid" style={{ marginBottom: '2rem' }}>
                                    <div className="glass-card">
                                        <h3>Gerçek Güven Skoru</h3>
                                        <div className="score-display">
                                            <span className={`score-value ${analysisResult.true_trust_score < 3.0 ? 'danger' : 'safe'}`}>
                                                {Number(analysisResult.true_trust_score).toFixed(2)}
                                            </span>
                                            <span className="score-max">/ 5.0</span>
                                        </div>
                                        <div className="bot-percentage">
                                            En güncel {analysisResult.analyzed_reviews_count || analysisResult.total_reviews} yorum incelendi.
                                            {analysisResult.analyzed_reviews_count && analysisResult.total_reviews > analysisResult.analyzed_reviews_count && (
                                                <> (toplam {analysisResult.total_reviews} arasından)</>
                                            )}
                                            {' '}İhlal oranı: %{analysisResult.bot_percentage}
                                        </div>
                                    </div>

                                    <div className="glass-card">
                                        <h3>İstatistikler</h3>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
                                            <div className="stat-row">
                                                <span className="stat-label">Toplam Değerlendirme Sayısı:</span>
                                                <strong className="stat-val">{analysisResult.total_ratings}</strong>
                                            </div>
                                            <div className="stat-row">
                                                <span className="stat-label">Toplam Yorum Sayısı:</span>
                                                <strong className="stat-val">{analysisResult.total_reviews}</strong>
                                            </div>
                                            <div className="stat-row">
                                                <span className="stat-label">İncelenen Yorum:</span>
                                                <strong className="stat-val" style={{ color: 'var(--accent-blue)' }}>{analysisResult.analyzed_reviews_count || analysisResult.total_reviews}</strong>
                                            </div>
                                            <div className="stat-row">
                                                <span className="stat-label">Fotoğraflı Değerlendirme:</span>
                                                <strong className="stat-val" style={{ color: 'var(--accent-blue)' }}>{analysisResult.photo_reviews_count || 0}</strong>
                                            </div>
                                            <div className="stat-row">
                                                <span className="stat-label" style={{ color: 'var(--accent-red)' }}>Şüpheli Yorum Tespiti:</span>
                                                <strong className="stat-val" style={{ color: 'var(--accent-red)' }}>{analysisResult.suspicious_reviews?.length || 0}</strong>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="glass-card">
                                        <h3>E-Ticaret Sitesi Skoru</h3>
                                        <div className="score-display">
                                            <span className="score-value safe">{Number(analysisResult.platform_score).toFixed(1)}</span>
                                            <span className="score-max">/ 5.0</span>
                                        </div>
                                        <p style={{ color: 'var(--text-muted)', marginTop: '1rem', fontSize: '0.9rem' }}>
                                            E-ticaret arayüzünde görünen manipüle edilmiş genel ortalama.
                                        </p>
                                    </div>
                                </div>

                                {/* Graph & Time Series Container */}
                                {analysisResult.graph_data && analysisResult.time_series && (
                                    <div className="analytics-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem', marginBottom: '2rem' }}>
                                        {/* Ağ Görselleştirme */}
                                        <div className="glass-card" style={{ height: '480px', display: 'flex', flexDirection: 'column' }}>
                                            <h3 style={{ marginBottom: '0.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>İnteraktif Ağ Analizi (Neo4j)</h3>
                                            <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '1rem', lineHeight: '1.4' }}>
                                                Bu grafik, yorum yapan kullanıcıların ürünle olan ilişkisini gösterir. 
                                                <span style={{ color: '#ef4444', fontWeight: 'bold' }}> Kırmızı noktalar</span> şüpheli/bot hesapları, 
                                                <span style={{ color: '#22c55e', fontWeight: 'bold' }}> yeşil noktalar</span> organik hesapları temsil eder. Kümelenme (Swarm) tespiti için kullanılır. 
                                                <br/><strong>İpucu:</strong> Bir noktayı sabitlemek veya serbest bırakmak için üzerine tıklayın.
                                            </p>
                                            <div style={{ flex: 1, position: 'relative', overflow: 'hidden', borderRadius: '8px', background: 'rgba(0,0,0,0.2)' }}>
                                                <ForceGraph2D
                                                    graphData={analysisResult.graph_data}
                                                    nodeLabel="name"
                                                    nodeColor={node => {
                                                        const baseColor = node.group === 1 ? '#3b82f6' : (node.group === 3 ? '#ef4444' : '#22c55e');
                                                        return node.fx ? '#f59e0b' : baseColor; // Sabitlenmişse turuncu olsun
                                                    }}
                                                    nodeVal={node => node.val || 2}
                                                    linkColor="color"
                                                    linkWidth={1}
                                                    width={800}
                                                    height={350}
                                                    backgroundColor="transparent"
                                                    onNodeDrag={(node) => {
                                                        node.fx = node.x;
                                                        node.fy = node.y;
                                                    }}
                                                    onNodeDragEnd={node => {
                                                        node.fx = node.x;
                                                        node.fy = node.y;
                                                    }}
                                                    onNodeClick={node => {
                                                        if (node.id === 'product') return; // Ana düğüm hep sabit kalmalı
                                                        if (node.fx) {
                                                            node.fx = null;
                                                            node.fy = null;
                                                        } else {
                                                            node.fx = node.x;
                                                            node.fy = node.y;
                                                        }
                                                    }}
                                                />
                                            </div>
                                        </div>
                                        
                                        {/* Zaman Serisi / Swarm Grafiği */}
                                        <div className="glass-card" style={{ height: '480px', display: 'flex', flexDirection: 'column' }}>
                                            <h3 style={{ marginBottom: '0.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>Zaman Serisi (Yorum Patlaması / Swarm)</h3>
                                            <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '1rem', lineHeight: '1.4' }}>
                                                Bu grafik, yorumların zaman içindeki dağılımını gösterir. Kısa bir zaman diliminde aniden artan <span style={{ color: '#ef4444', fontWeight: 'bold' }}>kırmızı noktalar (şüpheli yorumlar)</span>, organize bir bot saldırısını (Yorum Patlaması) işaret eder.
                                            </p>
                                            <div style={{ flex: 1, paddingRight: '1rem' }}>
                                                <ResponsiveContainer width="100%" height="100%">
                                                    <LineChart data={analysisResult.time_series}>
                                                        <CartesianGrid strokeDasharray="3 3" stroke="#333" />
                                                        <XAxis dataKey="date" stroke="#888" tick={{fontSize: 12}} />
                                                        <YAxis stroke="#888" />
                                                        <RechartsTooltip 
                                                            contentStyle={{ backgroundColor: '#1a1a2e', borderColor: '#333', color: '#fff' }}
                                                            itemStyle={{ color: '#fff' }}
                                                        />
                                                        <Legend />
                                                        <Line type="monotone" dataKey="organic" name="Organik" stroke="#22c55e" strokeWidth={2} activeDot={{ r: 8 }} />
                                                        <Line type="monotone" dataKey="suspicious" name="Şüpheli (Bot)" stroke="#ef4444" strokeWidth={2} activeDot={{ r: 8 }} />
                                                    </LineChart>
                                                </ResponsiveContainer>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* Suspicious Reviews List */}
                                {analysisResult.suspicious_reviews && analysisResult.suspicious_reviews.length > 0 && (
                                    <div className="glass-card" style={{ width: '100%' }}>
                                        <h3 style={{ color: 'var(--accent-red)', marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '1rem' }}>
                                            Ağ İhlali Tespit Edilen Yorumlar
                                        </h3>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                                            {analysisResult.suspicious_reviews.map((rev, idx) => (
                                                <div key={idx} className="review-item">
                                                    <p className="review-text">
                                                        "{rev.text}"
                                                    </p>
                                                    <span className="review-reason">
                                                        🕵️ Sebep: {rev.reason}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {analysisResult.suspicious_reviews && analysisResult.suspicious_reviews.length === 0 && (
                                    <div className="glass-card" style={{ width: '100%', textAlign: 'center' }}>
                                        <h3 style={{ color: 'var(--accent-green)' }}>Hiçbir Şüpheli Yorum Bulunamadı</h3>
                                        <p style={{ color: 'var(--text-muted)', marginTop: '1rem' }}>Ürün incelemeleri organik görünüyor. Bot ağ tespiti sıfır (0).</p>
                                    </div>
                                )}
                            </>
                        )}
                    </>
                )}

                {currentTab === 'history' && (
                    <div className="history-container">
                        {isLoadingHistory ? (
                            <div className="loading-history">Veriler yükleniyor...</div>
                        ) : historyData.length === 0 ? (
                            <div className="glass-card" style={{ textAlign: 'center' }}>Henüz kaydedilmiş bir tarama yok.</div>
                        ) : (
                            <>
                                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '1rem' }}>
                                    <button 
                                        onClick={deleteAllHistory}
                                        style={{ background: 'rgba(239, 68, 68, 0.2)', color: '#fca5a5', border: '1px solid rgba(239, 68, 68, 0.5)', padding: '0.5rem 1rem', borderRadius: '8px', cursor: 'pointer' }}
                                    >
                                        🗑️ Tüm Geçmişi Temizle
                                    </button>
                                </div>
                                <div className="history-grid">
                                {historyData.map(item => (
                                    <div key={item.id} className="glass-card history-card">
                                        <div className="history-header">
                                            <div className="history-date">
                                                {new Date(item.created_at).toLocaleString('tr-TR')}
                                            </div>
                                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                                <a href={item.url} target="_blank" rel="noreferrer" className="history-url">
                                                    Ürüne Git ↗
                                                </a>
                                                <button 
                                                    onClick={() => deleteHistoryItem(item.id)}
                                                    style={{ background: 'transparent', border: 'none', color: '#fca5a5', cursor: 'pointer', fontSize: '1.2rem', padding: '0 0.5rem' }}
                                                    title="Sil"
                                                >
                                                    🗑️
                                                </button>
                                            </div>
                                        </div>
                                        
                                        <div className="history-scores">
                                            <div className="h-score">
                                                <span className="h-lbl">Güven Skoru</span>
                                                <span className={`h-val ${item.true_trust_score < 3.0 ? 'danger' : 'safe'}`}>
                                                    {item.true_trust_score}
                                                </span>
                                            </div>
                                            <div className="h-score">
                                                <span className="h-lbl">Bot Oranı</span>
                                                <span className="h-val">%{item.bot_percentage}</span>
                                            </div>
                                            <div className="h-score">
                                                <span className="h-lbl">İncelenen</span>
                                                <span className="h-val">{item.total_reviews} Yorum</span>
                                            </div>
                                        </div>

                                        <button 
                                            className="toggle-detail-btn"
                                            onClick={() => toggleHistoryDetail(item.id)}
                                        >
                                            {expandedHistoryId === item.id ? 'Detayları Gizle' : 'Şüpheli Yorumları Gör'}
                                        </button>

                                        {expandedHistoryId === item.id && item.suspicious_reviews && (
                                            <div className="history-details">
                                                {item.suspicious_reviews.length === 0 ? (
                                                    <p className="no-suspicious">Temiz - Şüpheli Yorum Yok</p>
                                                ) : (
                                                    item.suspicious_reviews.map((rev, idx) => (
                                                        <div key={idx} className="h-rev-item">
                                                            <p>"{rev.text}"</p>
                                                            <small>Sebep: {rev.reason}</small>
                                                        </div>
                                                    ))
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                            </>
                        )}
                    </div>
                )}
            </main>
        </div>
    )
}

export default App
