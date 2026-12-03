---
layout: post
title: "SpinQuant 논문 리뷰 - Q와 K를 함께 돌려도 attention score는 같다"
description: "같은 rotation이 Q와 K의 dot product를 보존하는 과정과, SpinQuant가 quantized model의 loss로 rotation을 고르는 이유를 살펴본다."
date: 2026-11-04 17:34:00 +0900
permalink: /2026/11/spinquant.html
category: "Paper Review"
subcategory: "LLM Quantization"
paper_publication_at: "2024-05-26"
paper_publication_source: "https://arxiv.org/abs/2405.16406"
tags: [deep-learning, llm, quantization, ptq, spinquant, paper-review]
comments: true
image: /assets/spinquant/attention-rotations.png
---

## 들어가며

길이가 $10$인 vector를 두 개의 직교하는 축으로 읽는다고 해 보자. 파란 vector와 첫째 축이 나란하면 좌표는 $(10,0)$이다. 노란 축을 $45^\circ$ 돌리면 같은 파란 vector의 좌표가 $(7.07,-7.07)$로 바뀐다. Vector 길이는 여전히 $10$이지만, 두 좌표 중 절댓값이 가장 큰 값은 $10$에서 약 $7.07$로 작아졌다.

<div style="display: flex; flex-wrap: wrap; gap: 1rem; margin: 1.5rem 0;">
  <figure style="flex: 1 1 235px; min-width: 0; margin: 0;">
    <a href="/assets/spinquant/basis-0.png"><img src="/assets/spinquant/basis-0.png" alt="0도에서 파란 vector의 두 좌표가 10과 0인 필기 화면"></a>
    <figcaption style="margin-top: 0.4rem; font-size: 0.85em;">필기의 2D 예시. 0°에서는 vector가 첫째 축에 놓인다.</figcaption>
  </figure>
  <figure style="flex: 1 1 235px; min-width: 0; margin: 0;">
    <a href="/assets/spinquant/basis-45.png"><img src="/assets/spinquant/basis-45.png" alt="45도에서 같은 파란 vector의 두 좌표가 7.07과 -7.07인 필기 화면"></a>
    <figcaption style="margin-top: 0.4rem; font-size: 0.85em;">노란 basis를 45° 돌리면 절댓값이 8을 넘는 좌표가 1개에서 0개로 줄어든다.</figcaption>
  </figure>
</div>

두 캡처에서 기준으로 삼은 $8$은 설명을 위해 정한 값이다.

필기에서는 이 두 그림을 residual stream의 activation에 연결했다. Residual stream은 각 Transformer block에 이어지는 token representation이다. 어떤 token의 activation이 $(0.2,0.1,10,-0.3)$이라면, quantizer가 보는 숫자는 세 번째 channel에 크게 몰려 있다. 이 representation을 다른 orthonormal basis로 읽으면 큰 성분을 여러 좌표로 나눌 수 있다.

여기까지는 한 vector의 이야기다. 실제 attention 그림에서는 query와 key 양쪽에 같은 $R_3$가 들어간다. 필기에는 **“$R_3$를 query, key에 곱해주는데 왜 $R_3^{-1}$를 곱해주지 않나요?”**라고 적었다. 출력이 같으려면 두 rotation이 서로 지워져야 하는데, diagram의 위쪽 두 줄에는 같은 방향의 $R_3$가 그려져 있다.

> **SpinQuant: LLM Quantization with Learned Rotations**  
> Zechun Liu 외 · ICLR 2025  
> [논문 원문][paper] · [공식 코드][code]

## Part 1. Key를 transpose하는 곳에 inverse가 생긴다

[![SpinQuant 논문 Fig. 1b의 RoPE 뒤 Q와 K rotation 및 V와 output projection rotation](/assets/spinquant/attention-rotations.png)](/assets/spinquant/attention-rotations.png)  
*논문 Fig. 1(b). 위의 두 줄은 RoPE를 거친 query와 key가 모두 $R_3$를 지난 뒤 dot product에서 만나는 경로다. 아래의 value 경로는 $R_2$를 지나고, attention output에 붙은 $W_o$ 앞에서 $R_2^{-1}$를 만난다. [논문 §3.1][rotations]*

한 head에서 $Q$와 $K$는 각각 query들과 key들을 token별 행으로 모은 행렬이다. 여기서는 그림과 같이 RoPE를 지난 값을 $Q,K$라고 하자. 한 query와 한 key의 dot product가 해당 pair의 logit이 된다. 여기에 같은 $R_3$를 적용하면 좌표는 바뀌지만 두 token의 dot product는 그대로다. 필기에서도 답을 $QK^\top$를 계산하는 과정에서 찾았다.

**[설명용 유도 · 논문 Fig. 1(b)의 Q·K 경로]** [출처][rotations]

$$
\begin{aligned}
\frac{(QR_3)(KR_3)^\top}{\sqrt{d_h}}
  &= \frac{QR_3R_3^\top K^\top}{\sqrt{d_h}} \\
  &= \frac{QK^\top}{\sqrt{d_h}}.
\end{aligned}
$$

- $d_h$는 한 attention head의 feature dimension이다. $Q,K$의 각 행에 길이 $d_h$인 좌표가 들어 있다.
- $R_3$는 square orthogonal matrix다. 따라서 $R_3^\top=R_3^{-1}$이고 $R_3R_3^\top=I$다.
- $(KR_3)^\top$는 $R_3^\top K^\top$다. Key 경로에 같은 $R_3$를 넣어도, dot product에 들어갈 때 transpose 때문에 필기에서 찾던 inverse가 생긴다.

예를 들어 query가 $(10,0)$이고 key가 $(3,1)$이면 dot product는 $30$이다. 둘을 모두 $45^\circ$ 돌아간 basis에서 읽으면 각각 $(10/\sqrt{2},-10/\sqrt{2})$, $(4/\sqrt{2},-2/\sqrt{2})$가 된다. 두 곱을 더하면 $20+10=30$이다. 모든 query–key pair의 logit이 이와 같이 보존되므로, 같은 attention mask를 적용하고 softmax에 넣으면 각 key에 배정되는 attention weight도 그대로다. 이 등식은 두 경로에 **같은** orthogonal transform을 **RoPE 뒤**에 적용하고 quantization 오차를 넣기 전의 계산이다.

## Part 2. Value의 rotation은 output projection에서 상쇄된다

필기의 두 번째 질문은 key에는 $R_3$, value에는 $R_2$를 넣어도 되느냐는 것이었다. Fig. 1(b)에서 위의 두 줄은 **어느 token의 정보를 얼마나 가져올지** 정한다. 아래 줄의 value는 **가져올 정보의 좌표**를 제공한다. $R_3$가 위쪽에서 상쇄되면 attention weight는 그대로이고, 아래쪽에서는 가져온 value를 그 weight로 섞는다.

> “these two rotations can be offset in a full-precision network” [논문 §3.1, value rotation][rotations]

저자들이 말하는 두 rotation은 value의 $R_2$와 attention output projection 앞의 $R_2^{-1}$다. Value의 각 행을 새 basis로 바꾼 뒤 attention weight를 적용하면, 결과는 같은 value의 가중합을 새 basis로 읽은 값이다. 따라서 가중합을 계산한 뒤 기존 좌표로 되돌려도 attention output이 같다.

**[설명용 유도 · 논문 Fig. 1(b)와 Fig. 5를 한 head로 표기]** [출처][rotations]

$$
\begin{aligned}
A(VR_2)(R_2^\top W_o)
  &= (AV)R_2R_2^\top W_o \\
  &= AVW_o.
\end{aligned}
$$

- $A$는 attention weight 행렬이다. 왼쪽에서 $V$에 곱해 token 축을 따라 행을 섞는다.
- $R_2$는 오른쪽에서 value의 feature 축을 섞는다. 행렬의 순서를 유지한 채 괄호를 옮기면, 가중합 뒤에 $R_2$와 $R_2^\top$가 만나 상쇄된다.
- 여기서 $W_o$는 한 head에 해당하는 output projection weight의 부분이다. 여러 head에서는 head별 rotation을 반영한다. $R_2$는 value projection에, $R_2^\top$는 output projection에 미리 합칠 수 있다.

그림에는 key와 value를 rotation한 뒤 KV cache에 저장하기 전에 quantization이 들어간다. 다음 token이 attention을 계산할 때 cached key의 rounding error는 dot product와 softmax를 바꿀 수 있고, cached value의 오차는 attention weight로 가중된 채 output에 더해진다. $R_2^\top$를 곱해 원래 basis로 돌아오더라도, quantization에서 이미 round된 정보까지 복원되지는 않는다. 어떤 basis에서 그 오차가 생겼는지가 중요해지는 지점이다.

## Part 3. Full precision이 같아도 rounding error는 달라진다

첫 그림의 두 좌표를 보면 quantizer가 왜 rotation에 반응하는지 드러난다. Euclidean norm은 vector 전체의 길이를 읽는다. Quantizer는 각 좌표를 하나씩 정수 눈금에 맞춘다. 따라서 rotation은 norm을 유지하면서도, 공통 quantization step을 정하는 최댓값과 각 좌표가 눈금에 걸리는 위치를 모두 바꿀 수 있다.

[![FP32 입력 구간의 절반 폭 s/2와 dequantization 뒤 복원값 주변의 오차를 보여주는 세 줄 도식](/assets/quantization/dmqa-rounding-error.png)](/assets/quantization/dmqa-rounding-error.png)  
*고려대 Open DMQA Seminar 「Quantization」, 최지형 발표. 위쪽에서 한 눈금 주변의 폭 $s$인 구간을 보면, clipping 없이 nearest rounding하는 값들은 같은 정수로 모인다. 맨 아래에서 복원된 값은 그 구간의 가운데에 놓이고, 원래 값과의 차이는 최대 $s/2$다. [영상 10:45](https://www.youtube.com/watch?v=AyqfmOP-jZk&t=645s) · [발표자료 34쪽](https://dmqa.korea.ac.kr/uploads/seminar/%5B260313%20DMQA%20Open%20Seminar%5D%20Quantization.pdf#page=34)*
{: #seminar-rounding-error}

설명용으로 $(10,2)$를 대칭 정수 범위 $[-3,3]$에 quantize해 보자. 가장 큰 절댓값을 $3$에 맞추면 step은 $10/3$이고, 두 번째 좌표 $2$는 정수 $1$로 round된 뒤 $10/3$으로 복원된다. 같은 vector를 $45^\circ$ 좌표로 쓰면 $(12/\sqrt{2},-8/\sqrt{2})$다. 이번 step은 $4/\sqrt{2}$이고 두 좌표가 각각 $3$과 $-2$의 눈금에 정확히 들어간다. 각 좌표의 크기만으로 정해지는 보편적인 결과는 아니지만, **동일한 vector와 bit 수에서도 어떤 basis를 고르느냐에 따라 복원 오차가 달라진다**는 것을 볼 수 있다. [논문 §4.4][illustration]

[![LLaMA 2-7B의 열 번째 layer에서 QuaRot 적용 전후 FFN 입력 activation의 hidden dimension별 최솟값, 최댓값, percentile 비교](/assets/spinquant/quarot-ffn-activations.png)](/assets/spinquant/quarot-ffn-activations.png)  
*Ashkboos 외, QuaRot Fig. 1. 같은 LLaMA 2-7B의 열 번째 layer에서 FFN 입력을 비교했다. 파란색은 각 hidden dimension의 최솟값과 최댓값이고, 붉은색과 노란색은 각각 1·99 percentile과 25·75 percentile이다. 왼쪽에서는 파란 범위가 몇몇 차원에서 유난히 넓다. Randomized Hadamard를 적용한 오른쪽에서는 범위가 차원마다 비슷해진다. [원본 PDF 2쪽][quarot-activation-figure] · [제출 asset 라이선스 명시, 26쪽][quarot-assets-license]*
{: #quarot-activation-distribution}

QuaRot의 그림에서도 rotation이 바꾼 것은 FFN에 들어가는 activation의 좌표다. Activation 전체에 공통 step을 쓰는 quantizer라면, 이런 식으로 최댓값이 낮아질 때 가운데에 몰린 값들을 더 촘촘한 눈금에 담을 여지가 생긴다.

실제 model에서는 token마다 좌표가 다르고, 같은 크기의 오차라도 발생한 위치에 따라 뒤쪽 logit에 주는 영향이 다르다. SpinQuant는 calibration sequence에 대해 quantization을 포함한 forward를 수행하고 task loss를 계산한다. Pretrained weight를 고정한 채 이 loss의 gradient로 $R_1,R_2$를 업데이트한다. 다음 forward에서는 residual stream과 attention value가 바뀐 basis로 표현된다. 그러면 activation quantizer가 round하는 좌표가 달라지고, 그 rounding error가 뒤 layer를 거쳐 logit과 loss에 반영된다. [논문 §3.2][optimization]

- $R_1$은 residual stream 전체의 basis를 바꾼다. Attention과 FFN이 입력을 읽는 projection에는 역변환을 붙이고, 두 sublayer의 출력은 다시 residual stream의 basis로 보내 같은 좌표계끼리 더한다.
- $R_2$는 attention head 안의 value를 돌린다. $R_1$과 $R_2$는 학습 뒤 대응하는 weight에 합칠 수 있다.
- $R_3$는 RoPE 뒤 query와 key를, $R_4$는 FFN에서 SwiGLU를 지난 activation을 down projection 전에 돌린다. 두 rotation은 inference에서 계산하는 fixed Hadamard transform이다. [논문 §3.1–3.2][rotations]

필기에는 Stiefel manifold 옆에 **“이게 왜 필요한건데?”**라고 적었다. SpinQuant에서 이 manifold는 $R^\top R=I$를 만족하는 정사각 rotation matrix의 집합이다. $R$의 원소를 gradient 방향으로 바로 바꾸면 열의 길이와 열 사이의 각도도 바뀔 수 있다. 그러면 Part 2의 value 경로에서 $R_2$로 바꾼 좌표를 $R_2^\top$로 되돌릴 수 있다는 전제가 깨진다. Cayley update는 loss gradient를 이용해 **현재 rotation에 곱할 orthogonal matrix**를 만든다. [논문 §3.2][optimization]

**[논문 원문 · §3.2, 식 (3)–(4)]** [출처][optimization]

$$
\begin{aligned}
R' &= \Delta R(Y)R, \\[2pt]
\Delta R(Y) &= \bigl(I-\tfrac{\alpha}{2}Y\bigr)^{-1}
               \bigl(I+\tfrac{\alpha}{2}Y\bigr), \\[2pt]
Y &= \widehat G-\widehat G^\top.
\end{aligned}
$$

- $R$은 업데이트하려는 $R_1$ 또는 $R_2$다. $\widehat G$는 quantized model의 task loss gradient를 이용해 현재 $R$에서 만든 행렬이고, $\alpha$는 update의 step size다.
- $\widehat G$에서 자신의 transpose를 빼면 $Y^\top=-Y$인 skew-symmetric matrix가 된다. 필기에서처럼 두 인수의 곱을 보면 이유가 드러난다. $A=\tfrac{\alpha}{2}Y$로 놓으면 $I-A$와 $I+A$는 어느 순서로 곱해도 $I-A^2$다. Transpose를 취하면 $A$의 부호가 바뀌므로 이 두 인수의 역할이 바뀌고, 결과적으로 $\Delta R(Y)^\top=\Delta R(Y)^{-1}$가 된다.
- $R$과 $\Delta R(Y)$가 모두 orthogonal이므로 곱 $R^{\prime}$도 orthogonal이다. 따라서 다음 iteration에서도 앞서 본 $RR^\top=I$가 성립하고, quantization 전 equivalent path를 유지하며 quantized loss에 맞춰 basis를 바꿀 수 있다.

[![Cayley SGD with Momentum의 Algorithm 1. 6행에서 skew-symmetric matrix를 만들고 9–12행에서 다음 rotation의 근삿값을 계산한다.](/assets/spinquant/cayley-sgd-algorithm-1.png)](/assets/spinquant/cayley-sgd-algorithm-1.png)  
*Jun Li, Li Fuxin, Sinisa Todorovic, Efficient Riemannian Optimization on the Stiefel Manifold via the Cayley Transform (ICLR 2020). [Algorithm 1 원본 PDF 5쪽][cayley-algorithm]*
{: #cayley-sgd}

> **논문 원문** · “an iterative estimation of the Cayley transform that efficiently uses only matrix multiplications”  
> [Li 외 §3.2.1, 4쪽][cayley-iteration]

위 식의 inverse는 큰 행렬에서 계산 비용이 든다. Li 외는 같은 update를 식 (5)의 fixed-point 형태로 써서 matrix multiplication을 반복해 근사한다. 그림 6행의 $W_k$가 SpinQuant 식에서 $Y$의 역할을 한다. 9행에서 다음 rotation의 초깃값을 잡고, 10–11행에서 직전 근삿값을 다시 식에 넣는다. 12행은 지정한 횟수만큼 반복한 값을 다음 rotation으로 사용한다. 위 수식의 orthogonality 보장은 closed form에 적용된다. 그림의 유한 반복은 그 결과의 근삿값을 준다. [Li 외 §3.2.1][cayley-iteration] · [SpinQuant §3.2][optimization]

그림은 momentum까지 포함한 원 논문의 알고리즘이다. SpinQuant 공개 학습 코드의 `SGDG` 호출은 기본값 `momentum=0`을 사용한다. [학습 코드][cayley-training-code] · [Optimizer 코드][cayley-optimizer-code]

## Part 4. 같은 네 위치에서 random rotation과 learned rotation을 비교한다

논문 Table 2에서 LLaMA-3 8B의 W4A4KV4 열을 고정하고, 네 rotation을 모두 사용한 두 행을 비교해 보자. W4A4KV4는 weight, activation, KV cache를 각각 4 bit로 quantize한 평가 조건이다. [논문 §4.3.1과 Table 2][table-two]

*LLaMA-3 8B · W4A4KV4 · 8개 zero-shot commonsense reasoning task의 평균 accuracy.*

| Rotation 설정 | 적용 위치 | 평균 accuracy (%) |
| --- | --- | ---: |
| Random Hadamard | $R_1,R_2,R_3,R_4$ | 63.9 |
| $\mathrm{SpinQuant}_{\mathrm{had}}$ | $R_1,R_2,R_3,R_4$ | 65.5 |

같은 모델과 bit-width에서 $R_1,R_2$를 학습한 쪽이 1.6 percentage points 높았다. 논문 §4.1의 학습 설정에서는 calibration 중 weight를 16-bit로 두고 quantized activation의 영향을 받아 rotation을 최적화했다. 학습 뒤에는 회전이 반영된 weight도 quantize해 최종 모델을 평가했다. 표의 수치는 최종 모델의 accuracy이며, 모든 token에서 rotation 이후의 오차가 줄었는지를 직접 측정한 값은 아니다. [논문 §4.1][settings] · [Table 2][table-two]

Fig. 1(b)에서 같은 $R_3$를 두 번 그린 선은 두 token이 **같은 basis**에서 비교된다는 뜻이다. Value가 도는 $R_2$는 output projection에서 되돌린다. 이 관계 덕분에 full-precision 계산을 유지하면서, 어디에 있는 좌표를 round할지가 달라진다. [SmoothQuant](/2026/11/smoothquant.html)가 channel의 크기를 서로 반대 방향으로 조절했다면, SpinQuant에서는 여러 channel을 섞어 만든 좌표에서 rounding을 수행한다.

[paper]: https://arxiv.org/html/2405.16406v4
[code]: https://github.com/facebookresearch/SpinQuant
[rotations]: https://arxiv.org/html/2405.16406v4#S3.SS1
[optimization]: https://arxiv.org/html/2405.16406v4#S3.SS2
[settings]: https://arxiv.org/html/2405.16406v4#S4.SS1
[table-two]: https://arxiv.org/html/2405.16406v4#S4.T2
[illustration]: https://arxiv.org/html/2405.16406v4#S4.SS4
[cayley-iteration]: https://arxiv.org/pdf/2002.01113#page=4
[cayley-algorithm]: https://arxiv.org/pdf/2002.01113#page=5
[cayley-training-code]: https://github.com/facebookresearch/SpinQuant/blob/8f47aa3f00e8662caf1a484153920a07e5281c3a/optimize_rotation.py#L104-L109
[cayley-optimizer-code]: https://github.com/facebookresearch/SpinQuant/blob/8f47aa3f00e8662caf1a484153920a07e5281c3a/train_utils/optimizer.py#L86-L97
[quarot-activation-figure]: https://proceedings.neurips.cc/paper_files/paper/2024/file/b5b939436789f76f08b9d0da5e81af7c-Paper-Conference.pdf#page=2
[quarot-assets-license]: https://proceedings.neurips.cc/paper_files/paper/2024/file/b5b939436789f76f08b9d0da5e81af7c-Paper-Conference.pdf#page=26
