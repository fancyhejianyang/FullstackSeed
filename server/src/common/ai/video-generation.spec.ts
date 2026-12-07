import { BadRequestException } from '@nestjs/common';
import {
  videoGenerationRequest,
  videoTaskId,
  videoTaskResult,
} from './video-generation';

describe('video generation protocol', () => {
  it('为图生视频注入首帧和固定视频参数（wan2.6 走 img_url）', () => {
    expect(
      videoGenerationRequest({
        model: 'wan2.6-i2v',
        prompt: '镜头向前推进',
        generationMode: 'imageToVideo',
        referenceImageDataUrl: 'data:image/png;base64,AAAA',
        resolution: '720P',
        ratio: '16:9',
        duration: 5,
      }),
    ).toMatchObject({
      input: {
        prompt: '镜头向前推进',
        img_url: 'data:image/png;base64,AAAA',
      },
      parameters: { resolution: '720P', ratio: '16:9', duration: 5 },
    });
  });

  it('为图生视频注入首帧和固定视频参数（wan2.7+ 走 media 数组）', () => {
    expect(
      videoGenerationRequest({
        model: 'wan2.7-i2v',
        prompt: '镜头向前推进',
        generationMode: 'imageToVideo',
        referenceImageDataUrl: 'data:image/png;base64,AAAA',
        resolution: '720P',
        ratio: '16:9',
        duration: 5,
      }),
    ).toMatchObject({
      input: {
        media: [{ type: 'first_frame', url: 'data:image/png;base64,AAAA' }],
      },
      parameters: { resolution: '720P', ratio: '16:9', duration: 5 },
    });
  });

  it('拒绝缺少首帧的图生视频请求', () => {
    expect(() =>
      videoGenerationRequest({
        model: 'wan2.6-i2v',
        prompt: '移动',
        generationMode: 'imageToVideo',
        resolution: '720P',
        ratio: '16:9',
        duration: 5,
      }),
    ).toThrow(BadRequestException);
  });

  it('按顺序提交图片与视频参考素材', () => {
    expect(
      videoGenerationRequest({
        model: 'wan3.0-video',
        prompt: '图1与视频1同框互动',
        generationMode: 'referenceToVideo',
        referenceMedia: [
          { type: 'reference_image', url: 'https://cdn/a.png' },
          { type: 'reference_video', url: 'https://cdn/b.mp4' },
        ],
        resolution: '480P',
        ratio: 'adaptive',
        duration: 5,
      }),
    ).toMatchObject({
      input: {
        media: [
          { type: 'reference_image', url: 'https://cdn/a.png' },
          { type: 'reference_video', url: 'https://cdn/b.mp4' },
        ],
      },
    });
  });

  it('拒绝缺少参考素材的多参考生视频请求', () => {
    expect(() =>
      videoGenerationRequest({
        model: 'wan3.0-video',
        prompt: '互动',
        generationMode: 'referenceToVideo',
        resolution: '480P',
        ratio: 'adaptive',
        duration: 5,
      }),
    ).toThrow(BadRequestException);
  });

  it('透传 Wan 3.0 的超宽画幅与 30 秒时长并限制提示词长度', () => {
    const request = videoGenerationRequest({
      model: 'wan3.0-video',
      prompt: '画'.repeat(20010),
      generationMode: 'textToVideo',
      resolution: '1080P',
      ratio: '21:9',
      duration: 30,
    });
    expect(request.input.prompt).toHaveLength(20000);
    expect(request.parameters).toMatchObject({
      resolution: '1080P',
      ratio: '21:9',
      duration: 30,
      prompt_extend: true,
    });
    expect(request.input).not.toHaveProperty('media');
  });

  it('解析异步任务编号、运行状态与视频地址', () => {
    expect(videoTaskId({ output: { task_id: 'task-1' } })).toBe('task-1');
    expect(videoTaskResult({ output: { task_status: 'RUNNING' } })).toEqual({
      status: 'pending',
    });
    expect(
      videoTaskResult({
        output: { task_status: 'SUCCEEDED', video_url: 'https://a/b.mp4' },
      }),
    ).toEqual({ status: 'succeeded', videoUrl: 'https://a/b.mp4' });
  });
});
