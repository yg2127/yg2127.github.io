---
layout: post
title: "SmoothQuant 논문 리뷰 - INT8 GEMM 앞에서 activation outlier 줄이기"
description: "Activation outlier를 weight 쪽으로 옮긴 뒤에도 하나의 INT8 GEMM을 쓸 수 있는 이유를 scale의 축과 적용 시점으로 풀어본다."
date: 2026-11-02 18:10:00 +0900
permalink: /2026/11/smoothquant.html
category: "Paper Review"
subcategory: "LLM Quantization"
paper_publication_at: "2022-11-18"
paper_publication_source: "https://arxiv.org/abs/2211.10438"
tags: [deep-learning, llm, quantization, ptq, smoothquant, paper-review]
comments: true
image: /assets/smoothquant/smoothing-example.png
---

## 들어가며

Linear layer에 들어가는 한 token의 activation이 $(1000,1,3)$이라고 해 보자. 세 값을 같은 간격으로 INT8에 담으면 가장 큰 값 $1000$ 때문에 간격이 약 $7.87$로 벌어진다. 그러면 $1$과 $3$은 모두 정수 $0$으로 round된다. 다음 layer에 전달되는 linear output에는 두 channel이 보태던 값이 빠진다.

필기에서는 큰 값이 특정 channel에 몰려 있으니 channel마다 다른 scale을 주면 되겠다고 정리했다. 그런데 바로 뒤에 이런 질문을 남겼다. **“channel 별 smoothing을 진행하면 INT8 GEMM 연산이 안되는거 아닌가 마찬가지로?”** SmoothQuant도 각 channel에 서로 다른 수를 쓰는데, 왜 곱셈 안에서 scale을 하나씩 처리할 필요가 없을까?

> **SmoothQuant: Accurate and Efficient Post-Training Quantization for Large Language Models**  
> Guangxuan Xiao 외 · ICML 2023  
> [논문 원문][paper] · [공식 코드][code]

## Part 1. 한 activation outlier가 다른 channel의 정밀도를 줄이는 이유

[![FP32의 −1.577과 192.344를 INT8의 −127과 127에 대응시킨 두 눈금](/assets/quantization/dmqa-fp32-int8-range.png)](/assets/quantization/dmqa-fp32-int8-range.png)  
*고려대 Open DMQA Seminar 「Quantization」, 최지형 발표. 위쪽 실수 범위의 양끝이 아래쪽 INT8 범위의 양끝으로 간다. 정수 눈금 사이의 254칸에 실수 범위를 나눠 담으므로 한 칸은 약 $0.7635$다. [영상 07:15](https://www.youtube.com/watch?v=AyqfmOP-jZk&t=435s) · [발표자료 21쪽](https://dmqa.korea.ac.kr/uploads/seminar/%5B260313%20DMQA%20Open%20Seminar%5D%20Quantization.pdf#page=21)*
{: #seminar-quantization-range}

그림은 실수의 최솟값과 최댓값에 맞춰 간격을 정하고, zero-point $z$로 실수 $0$이 대응하는 정수 위치를 조정하는 affine quantization 예시다. 글의 첫 예시에선 zero-point가 $0$인 symmetric quantization을 썼다. 절댓값이 가장 큰 값 $1000$을 양의 끝값 $127$에 맞추면 한 칸의 간격은 $1000/127$이 된다. 그 간격으로 각 값을 나누고 round한 뒤 다시 간격을 곱하면 $1000$은 복원된다. $1$과 $3$이 있던 자리는 둘 다 $0$으로 복원된다. 예를 들어 한 output channel에 대한 weight가 $(0,2,-1)$이면, 원래 dot product에는 이 작은 값들이 $2-3=-1$만큼 기여하지만 activation을 quantize한 뒤에는 그 기여가 $0$이 된다.

**[논문 원문 · §2, 식 (1)]** [출처][quantization]

$$
\begin{aligned}
X_q &= \operatorname{round}\!\left(\frac{X}{\Delta_X}\right), \\
\Delta_X &= \frac{\max(|X|)}{2^{N-1}-1}.
\end{aligned}
$$

- $X$는 linear layer가 받는 activation이다. 여기서는 $X$ 전체에 step $\Delta_X$ 하나를 두는 per-tensor quantization을 가정했다.
- $N$은 bit 수다. $N=8$이면 가장 큰 절댓값을 $127$에 대응시키고, $\Delta_X X_q$로 실수 값을 근사한다.

논문 §3에서 주목한 패턴은 큰 값이 몇몇 **input channel에 반복해서** 나타난다는 점이다. 선행연구 LLM.int8()에서는 attention projection과 FFN의 첫 linear layer를 조사했다. Activation의 절댓값이 6 이상인 경우를 세되, 같은 hidden dimension에서 여러 layer와 token에 걸쳐 반복되는 값에 주목했다. 저자들이 든 6.7B 모델의 예에서는 2,048-token sequence에서 발견한 약 15만 건이 hidden dimension 6개에 몰렸다. [Dettmers 외, LLM.int8() §4.1–4.2][llm-int8-outlier-study]

[![LLM.int8에서 모델 규모와 C4 perplexity에 따라 outlier가 나타나는 layer와 token의 비율을 비교한 두 그래프](/assets/smoothquant/llm-int8-outlier-coverage.png)](/assets/smoothquant/llm-int8-outlier-coverage.png)  
*Dettmers 외, LLM.int8() Fig. 3(a)–(b). 파란색은 outlier의 영향을 받은 layer 비율, 주황색은 token 비율이다. 왼쪽에서는 평가한 모델 규모에 따라, 오른쪽에서는 C4 perplexity에 따라 같은 비율을 읽는다. 왼쪽의 6.7B 지점에서 두 비율은 각각 100%와 약 75%다. 점이 관측값이고 곡선은 보간이다. [원본 PDF 7쪽][llm-int8-outlier-figure] · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)*
{: #llm-int8-outlier-coverage}

그래서 token별로 step을 따로 정해도, 각 token 안에서 큰 값 하나가 작은 channel의 정밀도를 좌우하는 문제가 남는다. 반면 input channel별 step을 쓰면 작은 값끼리 따로 눈금을 정할 수 있다. SmoothQuant Table 1에서 OPT-175B의 네 과제 평균은 per-token activation INT8 시뮬레이션에서 31.7%, per-channel에서는 71.4%였다. FP16은 71.6%였다. [SmoothQuant §3, Table 1][granularity]

## Part 2. Activation의 둘째 열을 나누고 weight의 둘째 행을 곱한다

SmoothQuant는 모델 학습 뒤, quantization에 들어가기 전에 linear layer를 다시 표현한다. 큰 activation이 반복되는 channel에서 값을 줄이고, 그 channel이 output에 주던 기여를 유지하도록 대응하는 weight 값을 키운다. 그러면 **quantization 전에는 같은 output**을 얻으면서 quantizer가 받는 activation의 range를 조절할 수 있다.

**[논문 원문 · §4, 식 (3)]** [출처][granularity]

$$
\begin{aligned}
Y &= XW \\
  &= (XS^{-1})(SW) \\
  &= \widehat X\widehat W, \\[2pt]
S &= \operatorname{diag}(s_1,\ldots,s_{C_i}).
\end{aligned}
$$

- $X$는 $T\times C_i$다. 한 행이 token, 한 열이 input channel이다. 오른쪽에 $S^{-1}$을 곱하면 $X$의 $j$번째 열을 $s_j$로 나눈다.
- $W$는 $C_i\times C_o$다. 한 행은 input channel 하나가 $C_o$개 output channel에 주는 weight다. 왼쪽에 $S$를 곱하면 $W$의 $j$번째 행에 같은 $s_j$가 곱해진다.
- $Y$의 한 칸은 token 하나와 output channel 하나의 dot product다. 그 안의 $X_{tj}W_{jo}$는 $(X_{tj}/s_j)(s_jW_{jo})$와 같으므로 각 항의 합도 같다. 여기서는 bias를 생략했다.

[![SmoothQuant 논문 Figure 5의 smoothing 전후 activation과 weight 행렬](/assets/smoothquant/smoothing-example.png)](/assets/smoothquant/smoothing-example.png)  
*논문 Fig. 5. 아래의 smoothing factor에서 둘째 값 $s_2=4$를 고르고, $X$의 둘째 열과 $W$의 둘째 행을 따라가면 서로 반대 방향으로 크기가 바뀐다. [논문 §4][smoothing]*

그림에서 두 token의 둘째 channel은 $(-16,8)$에서 $(-4,2)$로 줄어든다. 대응하는 weight 행 $(1,-1,-1)$은 $(4,-4,-4)$가 된다. 첫 token의 첫 output만 보면 이 channel의 기여는 $(-16)\times 1=-16$에서 $(-4)\times 4=-16$으로 유지된다. Activation 쪽의 전체 절댓값 최댓값은 $16$에서 $4$로 줄고, weight 쪽은 $2$에서 $4$로 커진다. 같은 INT8 per-tensor quantizer를 적용하면 activation step을 더 촘촘히 쓸 수 있고, weight는 더 넓은 range를 담아야 한다.

> “At runtime, the activations are smooth without scaling.” [논문 §4, Fig. 5 캡션][smoothing]

Inference에서 매번 별도의 smoothing 연산을 실행하지 않아도, 앞 layer가 이미 크기가 조절된 activation을 출력한다는 뜻이다. 이 동작을 보려면 $X$가 어디에서 오는지까지 따라가야 한다.

## Part 3. Smoothing은 어디에 있고 GEMM에는 무엇이 들어갈까

먼저 calibration sample을 pretrained model에 넣어 forward pass를 수행한다. 여기서 각 linear layer의 input channel에 들어온 절댓값 최댓값을 측정하고 weight 통계와 함께 $s$를 정한다. 그다음 $X$를 만들어 주는 연산과 $X$를 받아 쓰는 weight 양쪽에 $s$를 반영한다. 이때 pretrained model을 다시 학습할 gradient step은 없다. [논문 §4, p. 4][smoothing]

가령 $X$가 LayerNorm의 출력이라고 하자. LayerNorm이 token을 정규화한 뒤 channel $j$의 값에 $\gamma_j$를 곱하고 $\beta_j$를 더한다면, 두 parameter를 미리 $s_j$로 나눠 두면 된다. 이제 같은 LayerNorm 호출에서 $\widehat X_{tj}=(\gamma_j/s_j)\operatorname{Norm}(H)_{tj}+\beta_j/s_j$가 바로 나온다. 해당 출력을 함께 읽는 projection들은 같은 $s$가 반영된 weight를 사용해야 한다. 이 예처럼 앞 연산의 parameter에 접어 넣을 수 있을 때, input channel별 division은 별도의 kernel 호출로 남지 않는다. 논문은 residual add에서 직접 온 입력에는 추가 scaling이 필요할 수 있다고 설명한다. [논문 §4, p. 4][smoothing]

[![SmoothQuant 논문 Figure 3b의 per-token activation scale과 per-output-channel weight scale](/assets/smoothquant/gemm-scales.png)](/assets/smoothquant/gemm-scales.png)  
*논문 Fig. 3(b). 왼쪽 scale은 token 축 $T$, 오른쪽 scale은 output channel 축 $C_o$를 따른다. $C_i$는 두 행렬의 곱에서 합산되는 축이다. [논문 §3][granularity]*

이제 실제 GEMM에는 smoothing이 반영된 $\widehat X$와 $\widehat W$를 각각 INT8로 바꾼 값이 들어간다. 그림처럼 activation을 per-token, weight를 per-output-channel로 quantize하면 한 output 칸의 dot product에 같은 scale 두 개가 적용된다. 따라서 정수 dot product를 먼저 계산하고 output의 scale을 나중에 곱할 수 있다.

**[설명용 유도 · 논문 §3, 식 (2)의 한 output 원소]** [출처][granularity]

$$
\widetilde Y_{to}=\Delta_X[t]\,\Delta_W[o]\,
\underbrace{\sum_{j=1}^{C_i} X_q[t,j]\,W_q[j,o]}_{\text{integer dot product}}
$$

- $X_q,W_q$는 smoothing을 마친 뒤 quantize한 두 행렬이다. 그림의 $t,o$를 하나씩 고르면 두 scale은 $j$가 바뀌어도 그대로다. 두 행렬을 per-tensor로 quantize해도 각각의 scale이 합 바깥에 나온다.
- Activation quantizer가 input channel마다 다른 $\Delta_X[j]$를 사용하면, 그 계수는 각각 다른 곱에 붙는다. $j$마다 가중치가 다른 합은 정수 곱을 한 번 모두 더한 후 공통 scale을 곱하는 식으로 되돌릴 수 없다.

필기의 질문에 답하려면 두 종류의 scale을 구분해야 한다. $s_j$는 **어떤 실수 값이 quantizer에 들어가는지** 정하는 offline reparameterization이다. $\Delta$는 **그 실수 값을 어느 정수로 저장하고 어떻게 복원하는지** 정하는 quantization step이다. 두 scale이 적용되는 시점이 다르므로, input channel별 smoothing과 합 바깥에서 scaling하는 INT8 GEMM을 함께 쓸 수 있다.

## Part 4. 어디까지 weight 쪽으로 넘길까

필기에서는 $\alpha$를 키우면 activation range가 넓어진다고 적어뒀다. Fig. 5의 둘째 channel을 논문 식에 다시 넣어 보면 방향이 반대다. 이 channel의 activation 최대 절댓값은 $16$, weight는 $1$이므로 $\alpha$를 올리면 $s_2$가 커진다. Activation은 그만큼 더 작아지고 weight는 커진다.

**[논문 원문 · §4, 식 (4)]** [출처][smoothing]

$$
\begin{aligned}
s_j &= \frac{a_j^\alpha}{w_j^{1-\alpha}}, \\[2pt]
a_j &= \max(|X_{:j}|), \\
w_j &= \max(|W_{j:}|).
\end{aligned}
$$

- $a_j$는 calibration에서 얻은 activation column의 최대 절댓값이고 $w_j$는 대응하는 weight row의 최대 절댓값이다. 두 값이 양수일 때 $\alpha=0$이면 weight row를 최대 절댓값 $1$로 맞추고, $\alpha=1$이면 calibration에서 본 activation column을 최대 절댓값 $1$로 맞춘다.
- 같은 둘째 channel에 $\alpha=0.25,0.5,0.75$를 순서대로 넣으면 $s_2=2,4,8$이 된다. Activation 최대 절댓값은 $8,4,2$로 줄고 weight의 최대 절댓값은 $2,4,8$로 커진다. $\alpha=0.5$에서는 두 쪽의 최대 절댓값이 같은 $4$다.

[![OPT-175B LAMBADA accuracy를 migration strength별로 비교한 곡선](/assets/smoothquant/migration-strength.png)](/assets/smoothquant/migration-strength.png)  
*논문 Fig. 10. Activation만 INT8인 W16A8은 그래프 왼쪽에서, weight만 INT8인 W8A16은 오른쪽에서 크게 떨어진다. W8A8이 FP16에 가까운 구간은 가운데 $\alpha\approx 0.4$–$0.6$이다. [논문 §5.5][migration]*

이 그림은 OPT-175B의 LAMBADA 결과다. $\alpha=0.3$에서는 activation을 quantize한 W16A8과 W8A8이 함께 무너지고, $\alpha=0.7$에서는 weight를 quantize한 W8A16과 W8A8이 함께 떨어진다. 두 곡선을 같이 보면 어느 쪽을 INT8에 넣었을 때 accuracy가 떨어지는지 드러난다. 양끝 어디서든 quantization 전 $XW$는 수학적으로 같지만, round하고 난 뒤에는 어느 쪽의 오차가 커지는지가 달라진다. 저자들은 OPT와 BLOOM에서는 $\alpha=0.5$가 잘 맞았고, activation outlier가 더 두드러진 GLM-130B에서는 $0.75$를 예로 든다. [논문 §4][smoothing] · [논문 §5.5와 Fig. 10][migration]

처음 질문으로 돌아가면, SmoothQuant는 input channel마다 다른 숫자를 **GEMM에 들어오기 전**에 써서 activation과 weight의 range를 다시 배분한다. [SpinQuant](/2026/11/spinquant.html)는 같은 full-precision output을 보존하면서 activation의 좌표 축을 섞고, quantized model의 loss로 rotation을 고른다.

[paper]: https://proceedings.mlr.press/v202/xiao23c.html
[code]: https://github.com/mit-han-lab/smoothquant
[quantization]: https://proceedings.mlr.press/v202/xiao23c/xiao23c.pdf#page=2
[granularity]: https://proceedings.mlr.press/v202/xiao23c/xiao23c.pdf#page=3
[smoothing]: https://proceedings.mlr.press/v202/xiao23c/xiao23c.pdf#page=4
[migration]: https://proceedings.mlr.press/v202/xiao23c/xiao23c.pdf#page=9
[llm-int8-outlier-study]: https://arxiv.org/pdf/2208.07339v2#page=6
[llm-int8-outlier-figure]: https://arxiv.org/pdf/2208.07339v2#page=7
