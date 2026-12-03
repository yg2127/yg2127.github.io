---
layout: post
title: "ProtoGCN 구현 해설 - 손목 feature에 팔꿈치가 들어오는 경로"
description: "세 joint와 두 channel로 graph convolution을 계산하고, 같은 joint pair가 PRN과 action classifier에 어떻게 연결되는지 공식 코드에서 따라간다."
date: 2026-09-10 11:17:00 +0900
permalink: /2026/09/protogcn-implementation.html
category: "Paper Review"
paper_publication_at: "2024-11-28"
paper_publication_source: "https://arxiv.org/abs/2411.18941"
subcategory: "Skeleton Action Recognition / Graph Neural Network"
tags: [deep-learning, protogcn, paper-review, pytorch, skeleton, graph]
comments: true
image: /assets/protogcn/seminar/three-node-adjacency.png
---

한 frame에 팔꿈치, 손목, 어깨 세 joint가 있다고 하자. 각 joint는 두 channel의 feature를 갖는다. 이번 frame에서 손목의 새 feature를 만들 때 팔꿈치와 어깨의 값을 얼마나 섞을까? ProtoGCN에서는 joint 사이의 **topology**가 그 비율을 결정한다. 동작에 따라 팔꿈치에서 손목으로 향하는 weight가 바뀌면, 같은 팔꿈치 feature도 손목의 다음 representation에 다르게 반영된다.

발표를 준비하며 논문의 $AHW$를 보고 “행렬곱으로 AH^-1 W = H 를 하면 사이즈가 맞는지? 안맞지 않나?”라고 적어뒀다. $A$와 $H$ 둘 다 3차원인데 두 tensor를 어디서 어떻게 곱하는지가 걸렸다. 코드에는 “왜 출력값으로 출력 특징 x랑 gcl_graph를 같이 반환하지?”라는 질문도 남겼다. 팔꿈치에서 손목으로 가는 관계 하나를 따라가면 두 질문이 연결된다. [ProtoGCN 논문 §3.1][prelim] · [앞선 ProtoGCN 리뷰](/2026/12/protogcn.html)

## 손목에 들어오는 값을 한 channel씩 더하기

여기서는 한 frame 안에서 joint 사이의 aggregation부터 본다. 연속 frame의 같은 joint를 잇는 연결까지 함께 보려면 [ProtoGCN 리뷰의 ST-GCN 원도판](/2026/12/protogcn.html#stgcn-skeleton-graph)을 참고할 수 있다.

[![세 node의 연결 그림과 3×3 adjacency matrix](/assets/protogcn/seminar/three-node-adjacency.png)](/assets/protogcn/seminar/three-node-adjacency.png)
*내 세미나 발표 슬라이드 24. 그림 속 node 0, 1, 2에 설명용으로 팔꿈치, 손목, 어깨를 붙였다. 0에서 1로 가는 관계는 joint pair $(0,1)$에 해당한다.*

논문의 식 (1)은 feature projection과 graph aggregation을 한 줄로 적는다.

**[논문 원문 · §3.1 식 (1)]**

$$
H^{(l)}=\sigma\!\left(A^{(l)}H^{(l-1)}W^{(l)}\right)
$$

$W^{(l)}$는 각 joint와 frame의 feature를 projection하고, $A^{(l)}$는 그 값을 joint 사이에서 섞는다. $C$는 이때의 feature channel 수다. 이제 PyTorch 코드의 축으로 읽어보자. 코드는 먼저 `self.pre`의 $1\times1$ convolution, normalization, activation을 통해 projected feature `pre_x`를 만든다. 그 값을 adjacency tensor `A`와 함께 `torch.einsum`에 넘긴다. [논문 §3.1][prelim] · [GCN의 projection과 aggregation][gcn]

```python
x = torch.einsum('nkctv,nkcvw->nkctw', pre_x, A).contiguous()
```

**[코드 기반 재구성 · 위 `einsum`의 원소 하나]**

$$
Y_{n,k,c,t,w}=\sum_{v=0}^{V-1} P_{n,k,c,t,v}\,A_{n,k,c,v,w}
$$

$n$은 이 block에서 처리하는 사람별 sample index, $k$는 여러 topology를 나눠 계산할 때 쓰는 subset index, $c$는 그 subset 안의 feature channel, $t$는 frame이다. $P$는 `pre_x`다. 두 입력에 있고 출력에서 빠진 $v$는 **보내는 joint**다. 출력에 남은 $w$는 **받는 joint**다. $n,k,c,t,w$를 고정하면 들어오는 joint $v$만 바꿔 가며 더한다. 이 곱에서는 frame마다 해당 frame의 feature를 쓰고, 들어오는 joint 사이에서만 합을 낸다.

[![기본 topology와 correlation을 channel에 broadcast하고 channel별 difference를 더하는 그림](/assets/protogcn/seminar/topology-sum.png)](/assets/protogcn/seminar/topology-sum.png)
*내 세미나 발표 슬라이드 23. 한 subset에서 기본 topology와 inner product 기반 관계의 한 칸은 모든 channel로 broadcast된다. Difference 기반 관계는 같은 칸에서도 channel마다 다를 수 있다.*

예를 들어 팔꿈치·손목·어깨의 projected feature를 순서대로 $(4,10)$, $(2,1)$, $(8,2)$로 두자. 손목으로 들어오는 최종 weight는 $(0.9,0.4)$, $(0.5,0.5)$, $(0.1,0.2)$라고 하자. 한 사람, 한 subset, 한 frame만 두고 합산 직후를 계산한 설명용 예시다.

$$
\begin{aligned}
Y_{c=0,w=1}&=4(0.9)+2(0.5)+8(0.1)\\
           &=5.4\\[3pt]
Y_{c=1,w=1}&=10(0.4)+1(0.5)+2(0.2)\\
           &=4.9
\end{aligned}
$$

손목의 새 값에 팔꿈치가 기여한 몫은 첫 channel에서 $3.6$, 둘째에서 $4.0$이다. 이후 `unit_gcn`은 subset과 channel을 하나의 축으로 합쳐 `post` projection, normalization, residual, activation을 거친다. `GCN_Block`은 이어 temporal convolution과 block residual을 적용한다. 앞에서 계산한 $(5.4,4.9)$은 이 후속 연산에 들어가는 값이다. 이때 바뀌는 데이터는 GCN 안의 **joint feature**다. [GCN 구현][gcn] · [GCN_Block 구현][block]

## 같은 joint pair가 graph에도 남는다

방금 팔꿈치에서 손목으로 들어오는 첫 channel의 weight를 $0.9$로 뒀다. 코드를 보면 이 weight에는 sample들에 공유되는 $A_0$와, 현재 layer input으로 다시 계산하는 두 관계가 함께 들어간다. `conv1`과 `conv2`의 output을 시간 축으로 평균하면 joint마다 query와 key가 남는다. 두 vector의 inner product에 softmax를 적용한 `intra_graph`는 한 subset 안에서 joint pair마다 weight 하나를 준다. Pairwise difference에 `tanh`를 적용한 `inter_graph`는 같은 pair에서도 channel별 값을 준다. 각각 `beta[0]`과 `alpha[0]`을 곱한다. 여기서 $A_0$는 skeleton graph에서 초기화하는 learnable parameter다. [논문 §3.3][mte] · [GCN 구현][gcn]

**[코드 기반 재구성 · aggregation과 graph 반환]**

$$
\begin{aligned}
A&=A_0+B_{\mathrm{intra}}+B_{\mathrm{inter}},\\
D&=B_{\mathrm{intra}}+B_{\mathrm{inter}}.
\end{aligned}
$$

$B_{\mathrm{intra}}$와 $B_{\mathrm{inter}}$는 코드에서 계수까지 곱한 두 sample별 관계다. 예시의 $(0,1)$ 칸에서 $A_0$를 두 channel에 $0.4$씩 더했다고 두면, aggregation은 $A$의 $(0.9,0.4)$를 쓰고 `gcl_graph`에는 $D$의 $(0.5,0.0)$이 남는다. 전체 weight $A$는 feature를 섞는 데 쓰이고, 반환한 $D$에는 현재 입력에서 만든 관계가 channel별로 남는다. [GCN의 두 출력][gcn]

발표 필기에는 $A\to X\to Z$를 매 layer에서 반복하는지도 적었다. `self.gcn[i](x)`를 호출하는 루프에서 다음 block이 받는 argument는 `x`다. Graph는 별도 list에 넣고, 루프가 끝난 뒤 `get_graph[-1]`의 **마지막 block graph**를 꺼낸다. Backbone은 사람 축을 평균한 뒤 $V\times V$를 한 축으로 펴서 PRN에 전달한다. 사람 축 평균 전에는 사람마다 관계 값이 달라질 수 있고, 평균 뒤에는 한 clip에 대해 joint pair마다 vector 하나가 남는다. $V=3$이면 self-pair와 양방향 pair까지 $3^2=9$행이다. [Backbone의 block loop와 PRN 입력][backbone]

## 아홉 joint pair가 prototype을 고르는 방식

논문은 PRN이 representation을 “a combination of the learned prototype vectors”로 표현한다고 쓴다. 여기서 조합의 단위는 **joint pair 하나**다. 팔꿈치에서 손목으로 가는 관계 vector가 들어오면, PRN은 그 vector로 memory에 있는 prototype을 섞을 비율을 구한다. [논문 §3.2][prn]

**[논문 원문 · §3.2 식 (3)–(4)]**

$$
\begin{aligned}
R&=\operatorname{softmax}\!\left(XW_{\mathrm{query}}^{\mathsf T}\right),\\
Z&=RW_{\mathrm{memory}}.
\end{aligned}
$$

$X$의 한 행은 관계 vector다. $W_{\mathrm{query}}$는 그 행을 prototype마다 비교해 $P$개의 logit을 만든다. 코드의 `torch.softmax(..., dim=-1)`는 그 logit $P$개를 합이 1인 response로 바꾼다. $W_{\mathrm{memory}}$에는 조합할 prototype vector $P$개가 들어 있다. 필기에서 “Linear, softmax, Linear, dropout인데 w_mem으로 언제 대체되는거야?”라고 물었는데, 조합하는 곳은 두 번째 `Linear`인 `self.memory_matrix(query)`다. PyTorch의 `Linear(P, C, bias=False)`에서 `weight`의 shape는 $(C,P)$이므로 **각 열**이 $C$차원 prototype이다. 위 식에서 prototype을 $W_{\mathrm{memory}}$의 행에 놓은 표기와 같은 곱을 계산한다. Dropout은 조합한 $Z$에 적용된다. [공식 PRN 클래스][prn-code]

| 연산 | 한 사람·한 subset인 설명용 예시의 shape | $(0,1)$에 해당하는 값 |
| --- | --- | --- |
| 사람 축 평균 후 관계를 joint 축 두 개와 channel로 읽기 | $3\times3\times2$ | 팔꿈치–손목 관계 $(0.5,0.0)$ |
| 두 joint 축을 펴고 channel을 마지막에 배치 | $9\times2$ | $X$의 index 1인 행 |
| Prototype logit과 softmax | $9\times P$ | $R$의 index 1인 행, $P$개 응답의 합은 1 |
| Memory vector 조합 | $9\times2$ | $Z$의 index 1인 행, 두 channel의 reconstructed relation |

$P=3$이고 이 행의 logit을 $(\log 3,\log 2,0)$으로 만들면 response는 $(1/2,1/3,1/6)$이다. 다른 여덟 행도 각자의 response 합이 1이 된다. Prototype을 $(2,0),(0,3),(0,0)$으로 놓으면 이 행의 $Z$는 $(1,1)$이다. 설명용 배열에서 계산한 응답을 출력하면 다음과 같다.

```text
response shape: (9, 3)
response[1]:    (0.500000, 0.333333, 0.166667)
row sums:       (1, 1, 1, 1, 1, 1, 1, 1, 1)
Z[1]:           (1, 1)
```

PRN 이후 코드의 `reconstructed_graph`는 $Z$를 다시 channel과 joint pair 축으로 접고 $1\times1$ projection, normalization, ReLU를 적용한 뒤 channel을 평균한 값이다. [Backbone의 PRN 이후 연산][backbone]

## Train과 test에서 두 반환값이 쓰이는 곳

[![ProtoGCN 아키텍처와 MTE 및 classification 경로를 감싼 발표 표시](/assets/protogcn/seminar/slide-30.png)](/assets/protogcn/seminar/slide-30.png)
*내 세미나 발표 슬라이드 30. 파란 테두리는 action score에 이어지는 MTE와 backbone, classifier를 표시한다. 테두리 바깥의 PRN과 contrastive branch가 training loss에 연결된다.*

**Training.** `x, get_graph = self.extract_feat(keypoint)`에서 `x`는 마지막 backbone feature, `get_graph`는 위에서 계산한 reconstructed graph다. `self.cls_head(x)`가 frame·joint·사람 축을 pooling하고 linear classifier를 지나 action score를 만든다. Head의 `loss` method는 이 score의 classification loss에 reconstructed graph로 계산한 class-specific contrastive loss를 가중해 더한다. Auxiliary loss의 gradient는 PRN과 마지막 block의 sample별 graph 연산을 지나 해당 block의 입력 feature를 만든 앞선 공유 backbone으로 이어진다. 이 parameter가 학습 중 바뀌면 다음 clip의 aggregation weight와 backbone feature도 달라질 수 있고, classifier는 그 feature를 받아 score를 계산한다. [Recognizer의 train forward][train] · [GCN classification head][head] · [Head의 loss][loss]

**Test.** 기본 `forward_test`에서도 같은 `extract_feat`가 호출되므로 PRN과 reconstructed graph는 계산된다. Score를 만드는 호출은 `self.cls_head(x)`다. Clip별 score를 모은 뒤 설정에 따라 clip을 평균한다. 결국 한 edge 값을 추적할 때 classification forward에서는 $A$를 사용한 aggregation을, auxiliary loss에서는 $D$에서 출발한 PRN을 따라가면 된다. 두 경로가 연결되는 곳은 학습하는 동안 공유하는 feature와 topology parameter다. [Recognizer의 test forward][test]

[prelim]: https://arxiv.org/html/2411.18941v2#S3.SS1
[prn]: https://arxiv.org/html/2411.18941v2#S3.SS2
[mte]: https://arxiv.org/html/2411.18941v2#S3.SS3
[gcn]: https://github.com/firework8/ProtoGCN/blob/ddf7f274f9f5d9e45a2fcfeb299bfb3fd7c2303d/protogcn/models/gcns/utils/gcn.py#L36-L119
[block]: https://github.com/firework8/ProtoGCN/blob/ddf7f274f9f5d9e45a2fcfeb299bfb3fd7c2303d/protogcn/models/gcns/protogcn.py#L39-L44
[prn-code]: https://github.com/firework8/ProtoGCN/blob/ddf7f274f9f5d9e45a2fcfeb299bfb3fd7c2303d/protogcn/models/gcns/protogcn.py#L52-L64
[backbone]: https://github.com/firework8/ProtoGCN/blob/ddf7f274f9f5d9e45a2fcfeb299bfb3fd7c2303d/protogcn/models/gcns/protogcn.py#L150-L189
[train]: https://github.com/firework8/ProtoGCN/blob/ddf7f274f9f5d9e45a2fcfeb299bfb3fd7c2303d/protogcn/models/recognizers/recognizergcn.py#L12-L25
[test]: https://github.com/firework8/ProtoGCN/blob/ddf7f274f9f5d9e45a2fcfeb299bfb3fd7c2303d/protogcn/models/recognizers/recognizergcn.py#L27-L75
[head]: https://github.com/firework8/ProtoGCN/blob/ddf7f274f9f5d9e45a2fcfeb299bfb3fd7c2303d/protogcn/models/heads/simple_head.py#L42-L65
[loss]: https://github.com/firework8/ProtoGCN/blob/ddf7f274f9f5d9e45a2fcfeb299bfb3fd7c2303d/protogcn/models/heads/base.py#L65-L77
