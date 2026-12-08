"""KB/QA 测试用的确定性数据集。"""

from __future__ import annotations

import json
from hashlib import sha256
from uuid import uuid4

from app.models import (
    Analysis,
    AnalysisJob,
    CardEvidence,
    KnowledgeCard,
    SubtitleTrack,
    TranscriptSegment,
    Video,
    utcnow,
)

TCP_SEGMENTS = [
    "这一讲从网络拥塞的成因开始，发送方无限制提高速率会填满路由器队列。",
    "队列填满后报文被丢弃，往返时延上升，有效吞吐反而下降。",
    "TCP 在发送端维护拥塞窗口 cwnd，表示当前允许在途的报文数量。",
    "慢启动阶段每经过一个往返时间，拥塞窗口就翻倍增长。",
    "达到慢启动阈值 ssthresh 后进入拥塞避免，改为线性增长；这种加性增、乘性减的循环就是 AIMD。",
    "发生超时或拥塞时，发送方把窗口减半，把有限带宽资源分配给更多连接。",
    "收到三个重复确认说明后续报文仍能到达，发送方执行快速重传。",
    "快速恢复阶段窗口减半后继续线性增长，避免重新从慢启动开始。",
]

TCP_TERMS = ["拥塞控制", "cwnd", "慢启动", "ssthresh", "AIMD", "资源分配", "快速恢复"]

TCP_CARDS = [
    {
        "title": "为什么需要拥塞控制",
        "explanation": "无限制发送会填满路由器队列，导致丢包和时延上升，因此发送方需要拥塞控制并根据反馈退让。",
        "key_points": ["队列填满", "丢包与时延上升"],
        "segments": [0, 1],
    },
    {
        "title": "拥塞窗口 cwnd",
        "explanation": "拥塞控制中的拥塞窗口 cwnd 是发送端维护的状态变量，表示当前允许在途的报文数量。",
        "key_points": ["发送端维护", "控制在途报文数量"],
        "segments": [2],
    },
    {
        "title": "慢启动与 ssthresh",
        "explanation": "慢启动阶段窗口每个往返时间翻倍，达到阈值 ssthresh 后进入拥塞避免。",
        "key_points": ["指数增长", "受 ssthresh 限制"],
        "segments": [3, 4],
    },
    {
        "title": "AIMD 与资源分配",
        "explanation": "拥塞避免采用 AIMD 线性增长，把有限带宽资源分配给更多连接。",
        "key_points": ["加性增乘性减", "资源分配"],
        "segments": [4, 5],
    },
    {
        "title": "快速重传与快速恢复",
        "explanation": "三个重复确认触发快速重传，快速恢复阶段窗口减半后继续线性增长。",
        "key_points": ["三个重复确认", "窗口减半"],
        "segments": [6, 7],
    },
]

OS_SEGMENTS = [
    "进程是资源分配的基本单位，线程是 CPU 调度的基本单位。",
    "同一进程内的线程共享地址空间，通信成本更低。",
    "创建进程需要复制页表和文件描述符，开销高于创建线程。",
    "线程切换需要保存寄存器、栈指针和程序计数器。",
    "进程切换还会切换地址空间，可能刷新 TLB。",
    "上下文切换过于频繁时，CPU 会把大量时间花在保存和恢复现场。",
]

OS_TERMS = ["进程", "线程", "上下文切换", "资源分配", "调度"]

OS_CARDS = [
    {
        "title": "进程与线程",
        "explanation": "进程是资源分配的基本单位，线程是 CPU 调度的基本单位，线程共享地址空间。",
        "key_points": ["资源分配 vs 调度", "共享地址空间"],
        "segments": [0, 1],
    },
    {
        "title": "上下文切换成本",
        "explanation": "线程切换保存寄存器和栈指针，进程切换还要切换地址空间并可能刷新 TLB。",
        "key_points": ["保存现场", "TLB 刷新"],
        "segments": [3, 4],
    },
    {
        "title": "线程共享地址空间",
        "explanation": "同一进程内的线程共享地址空间，因此通信成本更低，但同步问题更突出。",
        "key_points": ["通信成本低", "需要同步"],
        "segments": [1, 2],
    },
]


def seed_video_analysis(
    app,
    owner_id: str,
    *,
    title: str,
    part_number: int,
    texts: list[str],
    key_terms: list[str],
    cards: list[dict],
) -> dict:
    with app.state.session_factory() as db:
        video = Video(
            owner_id=owner_id,
            platform="bilibili",
            bvid=f"BVTEST{part_number:06d}",
            part_key=str(part_number),
            part_number=part_number,
            video_key=f"bilibili:BVTEST{part_number:06d}:{part_number}",
            title=title,
            uploader_name="测试 UP",
            original_url=f"https://www.bilibili.com/video/BVTEST{part_number:06d}?p={part_number}",
        )
        db.add(video)
        db.flush()

        track = SubtitleTrack(
            owner_id=owner_id,
            video_id=video.id,
            source_type="uploaded_srt",
            track_hash=sha256(f"{title}:{owner_id}".encode("utf-8")).hexdigest(),
            file_name=f"lesson-{part_number}.srt",
            segment_count=len(texts),
        )
        db.add(track)
        db.flush()

        segments: list[TranscriptSegment] = []
        for index, text in enumerate(texts):
            segment = TranscriptSegment(
                owner_id=owner_id,
                track_id=track.id,
                segment_index=index,
                source_block_index=index,
                start_seconds=float(index * 10),
                end_seconds=float(index * 10 + 10),
                raw_text=text,
                normalized_text=text,
            )
            db.add(segment)
            segments.append(segment)
        db.flush()

        job = AnalysisJob(
            owner_id=owner_id,
            video_id=video.id,
            subtitle_track_id=track.id,
            job_type="video_analysis",
            status="succeeded",
            stage="validating",
            progress=1.0,
            attempts=1,
            max_attempts=2,
            idempotency_key=f"seed-{uuid4()}",
            pipeline_version="v1-deepseek-chat",
            finished_at=utcnow(),
        )
        db.add(job)
        db.flush()

        summary = {
            "quick": {
                "headline": f"{title} 的核心内容",
                "bullets": [texts[0][:30]],
                "key_terms": key_terms,
            },
            "detailed": {"overview": "测试数据集总览。", "chapters": []},
        }
        analysis = Analysis(
            owner_id=owner_id,
            video_id=video.id,
            subtitle_track_id=track.id,
            job_id=job.id,
            pipeline_version="v1-deepseek-chat",
            model="fake",
            summary_json=json.dumps(summary, ensure_ascii=False),
            status="published",
            warnings_json="[]",
            published_at=utcnow(),
        )
        db.add(analysis)
        db.flush()

        card_ids: list[str] = []
        for index, spec in enumerate(cards):
            card = KnowledgeCard(
                owner_id=owner_id,
                video_id=video.id,
                analysis_id=analysis.id,
                card_index=index,
                card_type="concept",
                title=spec["title"],
                explanation=spec["explanation"],
                key_points_json=json.dumps(spec.get("key_points", []), ensure_ascii=False),
                status="suggested",
                starred=False,
            )
            db.add(card)
            db.flush()
            card_ids.append(card.id)
            for segment_index in spec["segments"]:
                db.add(
                    CardEvidence(
                        card_id=card.id,
                        segment_id=segments[segment_index].id,
                        owner_id=owner_id,
                    )
                )
        db.commit()
        return {
            "video_id": video.id,
            "track_id": track.id,
            "analysis_id": analysis.id,
            "segment_ids": [segment.id for segment in segments],
            "card_ids": card_ids,
        }


def seed_dataset(app, owner_id: str) -> dict:
    tcp = seed_video_analysis(
        app,
        owner_id,
        title="TCP 拥塞控制",
        part_number=1,
        texts=TCP_SEGMENTS,
        key_terms=TCP_TERMS,
        cards=TCP_CARDS,
    )
    os_info = seed_video_analysis(
        app,
        owner_id,
        title="操作系统进程与线程",
        part_number=2,
        texts=OS_SEGMENTS,
        key_terms=OS_TERMS,
        cards=OS_CARDS,
    )
    return {"tcp": tcp, "os": os_info}
