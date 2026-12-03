---
layout: content
title: Stack
permalink: /stack/
---

<div class="c-stack__grid">
{% assign topics = site.pages | where: 'layout', 'stack' | sort: 'title' %}
{% for topic in topics %}
  {% assign posts = site.categories[topic.category] %}
  {% if topic.exclude_series %}
    {% assign posts = posts | where_exp: 'post', 'post.series != topic.exclude_series' %}
  {% endif %}
  {% if posts.size > 0 %}
  <a class="c-stack__card" href="{{ topic.url | relative_url }}">
    <span class="c-stack__icon"><i class="{{ topic.icon | default: 'devicon-devicon-plain' }}"></i></span>
    <span class="c-stack__name">{{ topic.title | escape }}</span>
    <span class="c-stack__count">{{ posts.size }} posts</span>
  </a>
  {% endif %}
{% endfor %}
</div>
